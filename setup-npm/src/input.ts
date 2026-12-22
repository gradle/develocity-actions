import * as sharedInput from '../../build-scan-shared/src/input'

// The version this release of the action was tested with
const DEFAULT_AGENT_VERSION = '5.0.0'

// Only add the integrity of a package whose signature was verified
const KNOWN_AGENT_INTEGRITY: Record<string, string> = {
    '4.1.1': 'sha512-8fAEAgBKLH3ltdiAezMZoifTkEhBPBYMnt8UOOlrXOrfA/TJ3gqPUAFOpFVFb2sRPpHHP6Xlj5uH7/m1lx+Ohw==',
    '5.0.0': 'sha512-4WOt0qiTFn8qQrSxcQMgfr5L9MP6iWnDCYuBnLQn9jLiT72Xpe0V5l8Wsy+t31xJ35x8UOXI/HCzD8mTrAWg6w=='
}

export function getDevelocityNpmAgentUrlOverride(): string {
    return sharedInput.getInput('develocity-npm-agent-url-override')
}

export function getDevelocityNpmAgentVersion(): string {
    return sharedInput.getInput('develocity-npm-agent-version') || DEFAULT_AGENT_VERSION
}

export function getDevelocityNpmAgentIntegrity(): string {
    return agentIntegrity(
        getDevelocityNpmAgentUrlOverride(),
        getDevelocityNpmAgentVersion(),
        sharedInput.getInput('develocity-npm-agent-integrity')
    )
}

/**
 * The version says nothing about the package behind an override, so only an explicit integrity applies to it.
 */
export function agentIntegrity(urlOverride: string, version: string, integrity: string): string {
    const explicit = integrity.trim()
    // pacote skips the verification without an error when it cannot parse the integrity
    if (explicit && !/^sha512-[A-Za-z0-9+/]{86}==$/.test(explicit)) {
        throw new Error(
            "develocity-npm-agent-integrity is not a SHA-512 integrity: expected 'sha512-' followed by the hash in base64"
        )
    }
    return explicit || (urlOverride ? '' : KNOWN_AGENT_INTEGRITY[version] || '')
}

export function getDevelocityNpmAgentInstallLocation(): string {
    return sharedInput.getInput('develocity-npm-agent-install-location') || '~/.node_libraries'
}

export function getDevelocityPacoteVersion(): string {
    return sharedInput.getInput('develocity-pacote-version') || '21.0.0'
}
