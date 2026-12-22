import * as core from '@actions/core'
import * as exec from '@actions/exec'
import * as toolCache from '@actions/tool-cache'
import {createHash} from 'crypto'
import fs from 'fs'
import path from 'path'

const AGENT_PACKAGE = '@gradle-tech/develocity-agent'
const REGISTRY_URL = 'https://registry.npmjs.org'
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
 * On a self-hosted runner other jobs can be using agentDir. The agent is therefore prepared in a directory next to
 * it, and only replaces the installed one when it is complete and verified.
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
        replaceDirectory(agentDir, packageDir, path.join(stagingDir, 'previous'))
    } finally {
        fs.rmSync(stagingDir, {recursive: true, force: true})
    }
}

/**
 * Deliberately not pacote: npm would download its dependencies unverified, and it hashes the decompressed content when
 * a server sends the package with `Content-Encoding: gzip`.
 */
async function extractVerified(agent: AgentPackage, tarball: string, packageDir: string): Promise<void> {
    const {url, authorization} = splitCredentials(agent.urlOverride || registryUrl(agent.version))
    await toolCache.downloadTool(url, tarball, authorization)

    const actual = `sha512-${createHash('sha512').update(fs.readFileSync(tarball)).digest('base64')}`
    if (actual !== agent.integrity) {
        throw new Error(`the package has integrity ${actual}, expected ${agent.integrity}`)
    }
    core.info('Verified the integrity of the Develocity npm agent')

    // npm packages hold everything in a single top-level directory
    await toolCache.extractTar(tarball, packageDir, ['xz', '--strip-components=1'])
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
 * The HTTP client ignores the credentials of a URL, so they are sent as a header.
 */
function splitCredentials(rawUrl: string): {url: string; authorization: string | undefined} {
    const url = new URL(rawUrl)
    if (!url.username && !url.password) {
        return {url: rawUrl, authorization: undefined}
    }
    const credentials = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
    url.username = ''
    url.password = ''
    return {url: url.href, authorization: `Basic ${Buffer.from(credentials).toString('base64')}`}
}

function replaceDirectory(target: string, replacement: string, previous: string): void {
    const replaces = fs.existsSync(target)
    if (replaces) {
        fs.renameSync(target, previous)
    }
    try {
        fs.renameSync(replacement, target)
    } catch (error) {
        if (replaces) {
            fs.renameSync(previous, target)
        }
        throw error
    }
}
