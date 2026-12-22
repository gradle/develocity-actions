import * as core from '@actions/core'

import * as sharedInput from '../../build-scan-shared/src/input'

const DEFAULT_AGENT_BASE_URL = 'https://develocity-docker-build-agent.gradle.com'

// The version this release of the action was tested with
const DEFAULT_AGENT_VERSION = '0.9.0'

// Only add the checksum of a jar whose signature was verified
const KNOWN_AGENT_SHA256: Record<string, string> = {
    '0.9.0': '16943826bc7a03d76104e962e02d72880391e06b0fcd5bff43e76ba51b9d5ec3',
    '0.9.1': 'bd7d2a478b5c364ca563de6e8de0398a326801172c3357b90187b099c2e52ae1',
    '0.9.2': '9ca2f6eefa304ebcbad4c6d15102d3a90716a71bcd92cb2644592926097c8cd6'
}

export function getDevelocityUrl(): string {
    return sharedInput.getInput('develocity-url', {required: true})
}

export function getDevelocityProjectId(): string {
    return sharedInput.getInput('develocity-project-id')
}

export function getDevelocityAllowUntrustedServer(): boolean | undefined {
    if (!sharedInput.getInput('develocity-allow-untrusted-server')) {
        return undefined
    }
    return sharedInput.getBooleanInput('develocity-allow-untrusted-server')
}

export function getAgentUrl(): string {
    return agentDownloadUrl(sharedInput.getInput('develocity-docker-agent-url-override'), getAgentVersion())
}

export function getAgentSha256(): string {
    return agentSha256(
        sharedInput.getInput('develocity-docker-agent-url-override'),
        getAgentVersion(),
        sharedInput.getInput('develocity-docker-agent-sha256')
    )
}

function getAgentVersion(): string {
    return sharedInput.getInput('develocity-docker-agent-version') || DEFAULT_AGENT_VERSION
}

/**
 * The override is the full URL of the agent jar, so the version is ignored when it is set.
 */
export function agentDownloadUrl(urlOverride: string, version: string): string {
    return urlOverride || `${DEFAULT_AGENT_BASE_URL}/develocity-docker-agent-${version}.jar`
}

/**
 * The version says nothing about the jar behind an override, so only an explicit checksum applies to it.
 */
export function agentSha256(urlOverride: string, version: string, sha256: string): string {
    const explicit = sha256.trim().toLowerCase()
    if (explicit && !/^[0-9a-f]{64}$/.test(explicit)) {
        throw new Error('develocity-docker-agent-sha256 is not a SHA-256: expected 64 hexadecimal characters')
    }
    return explicit || (urlOverride ? '' : KNOWN_AGENT_SHA256[version] || '')
}

export function getPackageScanEnabled(): boolean {
    return sharedInput.getBooleanInput('develocity-package-scan-enabled', true)
}

export function getJavaHome(): string {
    return sharedInput.getInput('develocity-docker-agent-java-home')
}

export function getBuildxBuilder(): string {
    return sharedInput.getInput('buildx-builder')
}

export function getDrainTimeout(): number {
    return toSeconds('drain-timeout', sharedInput.getInput('drain-timeout'), 300)
}

export function getShutdownTimeout(): number {
    return toSeconds('shutdown-timeout', sharedInput.getInput('shutdown-timeout'), 120)
}

export function getAddJobSummary(): boolean {
    return sharedInput.getBooleanInput('add-job-summary', true)
}

export function toSeconds(name: string, value: string, fallback: number): number {
    if (!value.trim()) {
        return fallback
    }
    if (!/^\s*\d+\s*$/.test(value)) {
        core.warning(`Ignoring ${name}: '${value}' is not a whole number of seconds, using ${fallback}`)
        return fallback
    }
    return Number.parseInt(value, 10)
}
