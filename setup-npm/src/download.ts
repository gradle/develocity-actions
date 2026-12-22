import * as core from '@actions/core'
import {HttpClient} from '@actions/http-client'
import type {IncomingMessage, OutgoingHttpHeaders} from 'http'

const MAXIMUM_ATTEMPTS = 3
const MAXIMUM_REDIRECTS = 10
const RESPONSE_TIMEOUT_MILLISECONDS = 60_000
const REDIRECTS = [301, 302, 303, 307, 308]

// Conventional passwords for servers that take a token as the user name, or too short to mask without garbling the log
const PLACEHOLDER = /^(.{0,3}|x-oauth-basic)$/

class PermanentError extends Error {}

/**
 * Downloads the bytes exactly as the server sends them, whatever their `Content-Encoding`.
 */
export async function download(url: string, timeout = RESPONSE_TIMEOUT_MILLISECONDS): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await downloadOnce(url, timeout)
        } catch (error) {
            if (error instanceof PermanentError || attempt === MAXIMUM_ATTEMPTS) {
                throw error
            }
            core.info(`Download failed, retrying: ${error}`)
            await new Promise(resolve => setTimeout(resolve, attempt * 1000))
        }
    }
}

async function downloadOnce(rawUrl: string, timeout: number): Promise<Buffer> {
    let {url, authorization} = splitCredentials(rawUrl)
    // Redirects are followed here because the client rejects relative ones
    const client = new HttpClient('gradle/develocity-actions/setup-npm', [], {
        allowRedirects: false,
        socketTimeout: timeout
    })
    for (let redirects = 0; redirects <= MAXIMUM_REDIRECTS; redirects++) {
        const headers: OutgoingHttpHeaders = authorization ? {authorization} : {}
        const response = await client.get(url.href, headers)
        const status = response.message.statusCode ?? 0
        const location = response.message.headers.location
        if (REDIRECTS.includes(status) && location) {
            response.message.destroy()
            const next = new URL(location, url)
            if (url.protocol === 'https:' && next.protocol !== 'https:') {
                throw new PermanentError(`${url.origin} redirects from HTTPS to ${next.protocol}`)
            }
            if (next.origin !== url.origin) {
                authorization = undefined
            }
            url = next
            continue
        }
        if (status !== 200) {
            response.message.destroy()
            const message = `${url.origin} answered with status ${status}`
            throw status >= 500 || status === 408 || status === 429 ? new Error(message) : new PermanentError(message)
        }
        return await readBody(response.message, timeout)
    }
    throw new PermanentError(`more than ${MAXIMUM_REDIRECTS} redirects`)
}

/**
 * Deliberately not the client's own reader, which never settles when the connection drops or stalls.
 */
async function readBody(message: IncomingMessage, timeout: number): Promise<Buffer> {
    const timer = setTimeout(
        () => message.destroy(new Error(`the download did not complete within ${timeout / 1000}s`)),
        timeout
    )
    try {
        const chunks: Buffer[] = []
        for await (const chunk of message) {
            chunks.push(chunk)
        }
        return Buffer.concat(chunks)
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Masks the credentials of a URL in the log, and returns the URL without them.
 *
 * GitHub only masks a secret as it was stored, which is not how it appears in a URL when it had to be encoded.
 */
export function maskCredentials(rawUrl: string): string {
    if (!URL.canParse(rawUrl)) {
        return rawUrl
    }
    const parsed = new URL(rawUrl)
    if (!parsed.username && !parsed.password) {
        return rawUrl
    }
    const rawUserInfo = /^[^:]+:\/\/([^/?#]*)@/.exec(rawUrl)?.[1] ?? ''
    const separator = rawUserInfo.indexOf(':')
    const rawPassword = separator === -1 ? '' : rawUserInfo.substring(separator + 1)
    const rawUsername = separator === -1 ? rawUserInfo : rawUserInfo.substring(0, separator)

    const secrets = [rawUserInfo, `${parsed.username}:${parsed.password}`, basicCredentials(parsed)]
    const parts = PLACEHOLDER.test(decode(parsed.password))
        ? [rawUsername, parsed.username, decode(parsed.username)]
        : [rawPassword, parsed.password, decode(parsed.password)]
    secrets.push(...parts.filter(part => !PLACEHOLDER.test(part)))
    for (const secret of new Set(secrets)) {
        core.setSecret(secret)
    }
    return withoutCredentials(parsed).href
}

function splitCredentials(rawUrl: string): {url: URL; authorization: string | undefined} {
    if (!URL.canParse(rawUrl) || !/^https?:$/.test(new URL(rawUrl).protocol)) {
        throw new PermanentError('an agent with a known integrity can only be downloaded from an http(s) URL')
    }
    const url = new URL(rawUrl)
    if (!url.username && !url.password) {
        return {url, authorization: undefined}
    }
    return {url: withoutCredentials(url), authorization: `Basic ${basicCredentials(url)}`}
}

function basicCredentials(url: URL): string {
    return Buffer.from(`${decode(url.username)}:${decode(url.password)}`).toString('base64')
}

function withoutCredentials(url: URL): URL {
    const result = new URL(url)
    result.username = ''
    result.password = ''
    return result
}

function decode(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}
