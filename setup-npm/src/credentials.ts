import * as core from '@actions/core'

// Conventional passwords for servers that take a token as the user name, or too short to mask without garbling the log
const PLACEHOLDER = /^(.{0,3}|x-oauth-basic)$/

/**
 * Masks the credentials of a URL in the log, and returns the URL without them.
 *
 * GitHub only masks a secret as it was stored, which is not how it appears in a URL when it had to be encoded.
 */
export function maskCredentials(rawUrl: string): string {
    if (!URL.canParse(rawUrl)) {
        return rawUrl
    }
    const url = new URL(rawUrl)
    const {username, password} = url
    if (!username && !password) {
        return rawUrl
    }

    const secret = PLACEHOLDER.test(password) ? username : password
    const secrets = [secret, decode(secret)].filter(value => !PLACEHOLDER.test(value))
    for (const value of new Set([`${username}:${password}`, ...secrets])) {
        core.setSecret(value)
    }

    url.username = ''
    url.password = ''
    return url.href
}

function decode(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}
