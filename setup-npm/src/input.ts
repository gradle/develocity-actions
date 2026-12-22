import * as sharedInput from '../../build-scan-shared/src/input'

// The version this release of the action was tested with
const DEFAULT_AGENT_VERSION = '5.0.0'

export function getDevelocityNpmAgentUrlOverride(): string {
    return sharedInput.getInput('develocity-npm-agent-url-override')
}

export function getDevelocityNpmAgentVersion(): string {
    return sharedInput.getInput('develocity-npm-agent-version') || DEFAULT_AGENT_VERSION
}

export function getDevelocityNpmAgentInstallLocation(): string {
    return sharedInput.getInput('develocity-npm-agent-install-location') || '~/.node_libraries'
}

export function getDevelocityPacoteVersion(): string {
    return sharedInput.getInput('develocity-pacote-version') || '21.0.0'
}
