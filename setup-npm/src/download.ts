import * as core from '@actions/core'
import {HttpClient} from '@actions/http-client'
import type {OutgoingHttpHeaders} from 'http'

const MAXIMUM_ATTEMPTS = 3
const MAXIMUM_REDIRECTS = 10
const REDIRECTS = [301, 302, 303, 307, 308]

class PermanentError extends Error {}

/**
 * Downloads the bytes exactly as the server sends them, whatever their `Content-Encoding`.
 */
export async function download(url: string): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await downloadOnce(url)
        } catch (error) {
            if (error instanceof PermanentError || attempt === MAXIMUM_ATTEMPTS) {
                throw error
            }
            core.info(`Download failed, retrying: ${error}`)
            await new Promise(resolve => setTimeout(resolve, attempt * 1000))
        }
    }
}

async function downloadOnce(rawUrl: string): Promise<Buffer> {
    let {url, authorization} = splitCredentials(rawUrl)
    // Redirects are followed here because the client rejects relative ones
    const client = new HttpClient('gradle/develocity-actions/setup-npm', [], {allowRedirects: false})
    for (let redirects = 0; redirects <= MAXIMUM_REDIRECTS; redirects++) {
        const headers: OutgoingHttpHeaders = authorization ? {authorization} : {}
        const response = await client.get(url.href, headers)
        const status = response.message.statusCode ?? 0
        const location = response.message.headers.location
        if (REDIRECTS.includes(status) && location) {
            response.message.resume()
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
            response.message.resume()
            const message = `${url.origin} answered with status ${status}`
            throw status >= 500 || status === 408 || status === 429 ? new Error(message) : new PermanentError(message)
        }
        if (!response.readBodyBuffer) {
            throw new PermanentError('the HTTP client cannot read binary content')
        }
        return await response.readBodyBuffer()
    }
    throw new PermanentError(`more than ${MAXIMUM_REDIRECTS} redirects`)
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
    // Without a password, the user name is the secret
    const secrets = parsed.password
        ? [rawUserInfo.substring(separator + 1), parsed.password, decode(parsed.password)]
        : [rawUserInfo, parsed.username, decode(parsed.username)]
    secrets.push(basicCredentials(parsed))
    for (const secret of new Set(secrets.filter(Boolean))) {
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
