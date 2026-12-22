import * as core from '@actions/core'
import fs from 'fs'
import os from 'os'
import pacote from 'pacote'
import path from 'path'

const AGENT_PACKAGE = '@gradle-tech/develocity-agent'
const EXTRACTION_ATTEMPTS = 5

export interface AgentPackage {
    urlOverride: string
    version: string
    integrity: string
}

/**
 * Installs the agent into agentDir, replacing the content of the directory.
 *
 * pacote would extract a package while it downloads and verifies it. Getting the whole package first leaves agentDir
 * untouched when the download fails or the integrity does not match.
 */
export async function installAgent(
    {urlOverride, version, integrity}: AgentPackage,
    agentDir: string,
    timeout = 30_000
): Promise<void> {
    const tempDir = fs.mkdtempSync(path.join(process.env['RUNNER_TEMP'] || os.tmpdir(), 'develocity-npm-agent-'))
    const cache = path.join(tempDir, 'cache')
    try {
        // Not declared by the types, but passed on to the HTTP client
        const httpOptions = {timeout}
        const content = await pacote.tarball(urlOverride || `${AGENT_PACKAGE}@${version}`, {
            ...httpOptions,
            cache,
            ...(integrity ? {integrity} : {})
        })
        const tarball = path.join(tempDir, 'agent.tgz')
        fs.writeFileSync(tarball, content)
        await extract(tarball, agentDir, cache)
    } finally {
        cleanUp(tempDir)
    }
}

/**
 * pacote can still be writing to its cache after a failure, and a leftover must not hide the outcome of the installation.
 */
function cleanUp(tempDir: string): void {
    try {
        fs.rmSync(tempDir, {recursive: true, force: true, maxRetries: 3})
    } catch (error) {
        core.info(`Could not delete ${tempDir}: ${error}`)
    }
}

/**
 * On a self-hosted runner another job can be installing into the same directory, which makes both extractions fail.
 * The random delay keeps them from colliding again.
 */
async function extract(tarball: string, agentDir: string, cache: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            await pacote.extract(`file:${tarball}`, agentDir, {cache})
            return
        } catch (error) {
            if (attempt === EXTRACTION_ATTEMPTS) {
                throw error
            }
            await new Promise(resolve => setTimeout(resolve, Math.random() * attempt * 1000))
        }
    }
}
