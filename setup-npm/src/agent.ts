import * as core from '@actions/core'
import * as exec from '@actions/exec'
import {createHash} from 'crypto'
import fs from 'fs'
import path from 'path'
import * as tar from 'tar'

import {download} from './download'

const AGENT_PACKAGE = '@gradle-tech/develocity-agent'
const REGISTRY_URL = 'https://registry.npmjs.org'
const MAXIMUM_SWAP_ATTEMPTS = 10
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

export interface AgentPackage {
    urlOverride: string
    version: string
    integrity: string
    pacoteVersion: string
}

/**
 * Installs the agent into agentDir.
 *
 * On a self-hosted runner other jobs can be using agentDir, or installing into it. The agent is therefore prepared in
 * a directory next to it, and only replaces the installed one when it is complete and verified.
 */
export async function installAgent(agent: AgentPackage, agentDir: string): Promise<void> {
    fs.mkdirSync(path.dirname(agentDir), {recursive: true})
    const stagingDir = fs.mkdtempSync(path.join(path.dirname(agentDir), '.develocity-agent-'))
    try {
        const packageDir = path.join(stagingDir, 'package')
        fs.mkdirSync(packageDir)
        if (agent.integrity) {
            await extractVerified(agent, path.join(stagingDir, 'agent.tgz'), packageDir)
        } else {
            await extractWithPacote(agent, packageDir)
        }
        // pacote succeeds without extracting anything when it cannot parse the version or URL
        if (!fs.existsSync(path.join(packageDir, 'package.json'))) {
            throw new Error('no package was extracted, check the version or URL of the agent')
        }
        replaceDirectory(agentDir, packageDir, stagingDir)
    } finally {
        cleanUp(stagingDir)
    }
}

/**
 * It can hold the previous agent, whose files may belong to another user. That must not fail the installation.
 */
function cleanUp(stagingDir: string): void {
    try {
        fs.rmSync(stagingDir, {recursive: true, force: true})
    } catch (error) {
        core.info(`Could not delete ${stagingDir}: ${error}`)
    }
}

/**
 * Deliberately not pacote: npm would download its dependencies unverified, and it hashes the decompressed content when
 * a server sends the package with `Content-Encoding: gzip`.
 */
async function extractVerified(agent: AgentPackage, tarball: string, packageDir: string): Promise<void> {
    const content = await download(agent.urlOverride || registryUrl(agent.version))
    const actual = `sha512-${createHash('sha512').update(content).digest('base64')}`
    if (actual !== agent.integrity) {
        throw new Error(`the package has integrity ${actual}, expected ${agent.integrity}`)
    }
    core.info('Verified the integrity of the Develocity npm agent')

    fs.writeFileSync(tarball, content)
    // npm packages hold everything in a single top-level directory
    await tar.x({
        file: tarball,
        cwd: packageDir,
        strip: 1,
        strict: true,
        preserveOwner: false,
        filter: (_, entry) => {
            // As pacote does, so that every user can read the agent whatever the modes in the package
            if ('type' in entry) {
                const readable = entry.type === 'Directory' ? 0o777 : 0o666
                entry.mode = ((entry.mode ?? 0) | readable) & ~0o022
            }
            return true
        }
    })
}

async function extractWithPacote(agent: AgentPackage, packageDir: string): Promise<void> {
    const spec = agent.urlOverride || (agent.version === 'latest' ? AGENT_PACKAGE : `${AGENT_PACKAGE}@${agent.version}`)
    await exec.exec('npm', ['exec', '-y', '--', `pacote@${agent.pacoteVersion}`, 'extract', spec, packageDir])
}

function registryUrl(version: string): string {
    if (!EXACT_VERSION.test(version)) {
        throw new Error(
            `develocity-npm-agent-integrity requires an exact develocity-npm-agent-version, but it is '${version}'`
        )
    }
    return `${REGISTRY_URL}/${AGENT_PACKAGE}/-/develocity-agent-${version}.tgz`
}

/**
 * Another job can replace the target at any point, in which case this starts over: the last one to finish wins.
 */
function replaceDirectory(target: string, replacement: string, stagingDir: string): void {
    for (let attempt = 1; ; attempt++) {
        const previous = path.join(stagingDir, `previous-${attempt}`)
        const replaces = moveAside(target, previous)
        try {
            fs.renameSync(replacement, target)
            return
        } catch (error) {
            if (hasCode(error, 'ENOTEMPTY', 'EEXIST') && attempt < MAXIMUM_SWAP_ATTEMPTS) {
                continue
            }
            if (replaces && !fs.existsSync(target)) {
                fs.renameSync(previous, target)
            }
            throw error
        }
    }
}

/**
 * Returns whether there was a directory to move.
 */
function moveAside(directory: string, destination: string): boolean {
    try {
        fs.renameSync(directory, destination)
        return true
    } catch (error) {
        if (hasCode(error, 'ENOENT')) {
            return false
        }
        if (!hasCode(error, 'EXDEV')) {
            throw error
        }
    }
    // overlayfs cannot rename a directory that comes from the container image
    fs.cpSync(directory, destination, {recursive: true})
    try {
        fs.rmSync(directory, {recursive: true, force: true})
    } catch (error) {
        fs.cpSync(destination, directory, {recursive: true})
        throw error
    }
    return true
}

function hasCode(error: unknown, ...codes: string[]): boolean {
    return codes.includes((error as {code?: string}).code ?? '')
}
