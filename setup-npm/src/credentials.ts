import * as core from '@actions/core'

// Conventional passwords for servers that take a token as the user name, or too short to mask without garbling the log
const PLACEHOLDER = /^(.{0,3}|x-oauth-basic)$/

// Masking applies to the whole job, so values of other parameters, such as a repository name, must not be masked
const SECRET_PARAMETER =
    /token|secret|passw|pwd|credential|signature|api[-_]?key|access[-_]?key|^(sig|key|auth|authorization)$/i

export interface UrlOverride {
    url: string
    /** Safe to log */
    displayUrl: string
    headers: Record<string, string>
}

/**
 * The credentials are moved to a header because pacote sends the ones in a URL without decoding them.
 *
 * GitHub only masks a secret as it was stored, which is not how it appears in a URL when it had to be encoded.
 */
export function parseUrlOverride(rawUrl: string): UrlOverride {
    if (!URL.canParse(rawUrl)) {
        if (rawUrl.includes('://')) {
            throw new Error(
                'The URL override is not valid. Special characters in its credentials, such as / # or ?, must be percent-encoded'
            )
        }
        return {url: rawUrl, displayUrl: rawUrl, headers: {}}
    }
    const url = new URL(rawUrl)
    const {username, password} = url
    const hasCredentials = Boolean(username || password)

    const secrets = url.search
        .slice(1)
        .split('&')
        .map(parameter => parameter.split(/=(.*)/s))
        .filter(([name]) => SECRET_PARAMETER.test(decode(name)))
        .map(([, value = '']) => value)
    if (hasCredentials) {
        secrets.push(PLACEHOLDER.test(password) ? username : password)
        core.setSecret(`${username}:${password}`)
    }
    for (const value of new Set(secrets.flatMap(secret => [secret, decode(secret)]))) {
        if (!PLACEHOLDER.test(value)) {
            core.setSecret(value)
        }
    }

    url.username = ''
    url.password = ''
    const urlWithoutCredentials = url.href
    url.search = ''
    url.hash = ''
    return {
        url: hasCredentials ? urlWithoutCredentials : rawUrl,
        displayUrl: url.href,
        headers: hasCredentials
            ? {
                  authorization: `Basic ${Buffer.from(`${decode(username)}:${decode(password)}`).toString('base64')}`
              }
            : {}
    }
}

function decode(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}
