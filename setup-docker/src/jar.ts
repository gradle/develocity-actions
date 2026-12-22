import * as cache from '@actions/cache'
import * as core from '@actions/core'
import * as toolCache from '@actions/tool-cache'
import {createHash} from 'crypto'
import fs from 'fs'
import path from 'path'
import {pipeline} from 'stream/promises'

const AGENT_JAR_NAME = 'develocity-docker-agent.jar'
const CACHE_KEY_PREFIX = 'develocity-docker-agent-'

/**
 * Provides the agent jar, from the GitHub Actions cache when possible.
 *
 * The jar is only cached when its checksum is known. The checksum is the cache key, and is verified on
 * every use. It covers the jar only: restoring extracts whatever else the cache entry holds.
 */
export async function provideAgentJar(url: string, sha256: string, tempDirectory: string): Promise<string> {
    if (!sha256) {
        core.warning(
            'No SHA-256 is known for this Develocity Docker agent, so the download is neither verified nor cached. Set develocity-docker-agent-sha256 to verify it'
        )
        const directory = fs.mkdtempSync(path.join(tempDirectory, 'develocity-docker-agent-jar-'))
        return await download(url, path.join(directory, AGENT_JAR_NAME))
    }

    // The cache only restores to the path it was saved from, so the path has to be the same in every job
    const jar = path.join(tempDirectory, `develocity-docker-agent-${sha256}`, AGENT_JAR_NAME)

    // An earlier setup in the same job may be running its agent from this file, so never write over a valid one
    if (await matches(jar, sha256)) {
        core.info('Using the Develocity Docker agent already present in this job')
        return jar
    }
    fs.rmSync(jar, {force: true})

    if (await restore(jar, sha256)) {
        return jar
    }
    // A failed extraction can leave a partial jar behind, and the download refuses to overwrite a file
    fs.rmSync(jar, {force: true})

    await download(url, jar)
    const actual = await checksum(jar)
    if (actual !== sha256) {
        fs.rmSync(jar, {force: true})
        throw new Error(
            `The Develocity Docker agent downloaded from ${url} has SHA-256 ${actual}, expected ${sha256}. It was not started`
        )
    }
    core.info('Verified the SHA-256 of the Develocity Docker agent')
    await save(jar, sha256)
    return jar
}

async function download(url: string, destination: string): Promise<string> {
    core.info(`Downloading the Develocity Docker agent from ${url}`)
    return await toolCache.downloadTool(url, destination)
}

async function restore(jar: string, sha256: string): Promise<boolean> {
    if (!cache.isFeatureAvailable()) {
        core.info('The GitHub Actions cache is not available, so the Develocity Docker agent is not cached')
        return false
    }
    try {
        if (!(await cache.restoreCache([jar], cacheKey(sha256)))) {
            return false
        }
    } catch (error) {
        core.warning(`Could not restore the Develocity Docker agent from the cache: ${error}`)
        return false
    }
    if (await matches(jar, sha256)) {
        core.info('Restored the Develocity Docker agent from the cache and verified its SHA-256')
        return true
    }
    core.warning('The cached Develocity Docker agent does not have the expected SHA-256, downloading it instead')
    return false
}

async function save(jar: string, sha256: string): Promise<void> {
    if (!cache.isFeatureAvailable()) {
        return
    }
    try {
        await cache.saveCache([jar], cacheKey(sha256))
    } catch (error) {
        core.warning(`Could not cache the Develocity Docker agent: ${error}`)
    }
}

function cacheKey(sha256: string): string {
    return `${CACHE_KEY_PREFIX}${sha256}`
}

async function matches(file: string, sha256: string): Promise<boolean> {
    return fs.existsSync(file) && (await checksum(file)) === sha256
}

async function checksum(file: string): Promise<string> {
    const hash = createHash('sha256')
    await pipeline(fs.createReadStream(file), hash)
    return hash.digest('hex')
}
