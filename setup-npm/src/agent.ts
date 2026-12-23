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
    timeout?: number
): Promise<void> {
    const tempDir = fs.mkdtempSync(path.join(process.env['RUNNER_TEMP'] || os.tmpdir(), 'develocity-npm-agent-'))
    const cache = path.join(tempDir, 'cache')
    try {
        const content = await download({urlOverride, version, integrity}, cache, timeout)
        const tarball = path.join(tempDir, 'agent.tgz')
        fs.writeFileSync(tarball, content)

        const packageDir = path.join(tempDir, 'package')
        await pacote.extract(`file:${tarball}`, packageDir, {cache})
        if (!fs.existsSync(path.join(packageDir, 'package.json'))) {
            throw new Error('the package has no package.json')
        }
        await extract(tarball, packageDir, agentDir, cache)
    } finally {
        cleanUp(tempDir)
    }
}

/**
 * An override can contain credentials, and the messages of pacote contain the URL.
 */
async function download(
    {urlOverride, version, integrity}: AgentPackage,
    cache: string,
    timeout?: number
): Promise<Buffer> {
    // pacote sends pkgid as a header, also after a redirect to another host, and by default it contains the URL
    const untypedOptions = {pkgid: AGENT_PACKAGE, ...(timeout ? {timeout} : {})}
    const options = {...untypedOptions, cache, ...(integrity ? {integrity} : {})}
    if (!urlOverride) {
        return pacote.tarball(`${AGENT_PACKAGE}@${version}`, options)
    }
    try {
        return await pacote.tarball(urlOverride, options)
    } catch (error) {
        const {code, name} = error as {code?: string; name: string}
        throw new Error(`could not download the package from the overridden URL (${code ?? name})`)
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
 * An agent that is already complete must stay untouched, as another job can be using it.
 */
async function extract(tarball: string, packageDir: string, agentDir: string, cache: string): Promise<void> {
    let failure: unknown
    for (let attempt = 1; attempt <= EXTRACTION_ATTEMPTS; attempt++) {
        if (containsPackage(packageDir, agentDir)) {
            return
        }
        try {
            await pacote.extract(`file:${tarball}`, agentDir, {cache})
            if (containsPackage(packageDir, agentDir)) {
                return
            }
            failure = new Error(`${agentDir} was changed during the installation`)
        } catch (error) {
            failure = error
        }
        await new Promise(resolve => setTimeout(resolve, Math.random() * attempt * 1000))
    }
    if (!containsPackage(packageDir, agentDir)) {
        throw failure
    }
}

/**
 * Files that are not in the package are ignored, as pacote does not delete a node_modules directory in its destination.
 */
function containsPackage(packageDir: string, dir: string): boolean {
    try {
        return listFiles(packageDir).every(file =>
            fs.readFileSync(path.join(packageDir, file)).equals(fs.readFileSync(path.join(dir, file)))
        )
    } catch {
        return false
    }
}

function listFiles(dir: string): string[] {
    return fs
        .readdirSync(dir, {recursive: true, withFileTypes: true})
        .filter(entry => !entry.isDirectory())
        .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
}
