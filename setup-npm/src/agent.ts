import * as core from '@actions/core'
import fs from 'fs'
import os from 'os'
import pacote from 'pacote'
import path from 'path'

const AGENT_PACKAGE = '@gradle-tech/develocity-agent'

// Enough for 10 concurrent installations into one directory in local runs
const EXTRACTION_ATTEMPTS = 5

export interface AgentPackage {
    urlOverride: string
    version: string
    integrity: string
}

/**
 * pacote empties its destination before it reads the package, so agentDir must only be given to it with a package that
 * is known to be valid. Renaming a directory over agentDir is not an option: it fails when agentDir is a mount point or
 * comes from a container image.
 */
export async function installAgent(
    {urlOverride, version, integrity}: AgentPackage,
    agentDir: string,
    timeout = 30_000
): Promise<void> {
    const tempDir = fs.mkdtempSync(path.join(process.env['RUNNER_TEMP'] || os.tmpdir(), 'develocity-npm-agent-'))
    const cache = path.join(tempDir, 'cache')
    try {
        // Missing from the types of pacote
        const httpOptions = {timeout}
        const content = await pacote.tarball(urlOverride || `${AGENT_PACKAGE}@${version}`, {
            ...httpOptions,
            cache,
            ...(integrity ? {integrity} : {})
        })
        const tarball = path.join(tempDir, 'agent.tgz')
        fs.writeFileSync(tarball, content)

        const trialDir = path.join(tempDir, 'package')
        await pacote.extract(`file:${tarball}`, trialDir, {cache})
        if (!fs.existsSync(path.join(trialDir, 'package.json'))) {
            throw new Error('the package has no package.json')
        }
        await extract(tarball, agentDir, cache)
    } finally {
        cleanUp(tempDir)
    }
}

/**
 * pacote can still write to its cache after a failure.
 */
function cleanUp(tempDir: string): void {
    try {
        fs.rmSync(tempDir, {recursive: true, force: true, maxRetries: 3})
    } catch (error) {
        core.info(`Could not delete ${tempDir}: ${error}`)
    }
}

/**
 * Jobs on a self-hosted runner can share agentDir, and pacote does not support concurrent extractions into one directory.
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
