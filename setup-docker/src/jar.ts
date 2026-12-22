import * as core from '@actions/core'
import * as toolCache from '@actions/tool-cache'
import {createHash} from 'crypto'
import fs from 'fs'
import path from 'path'
import {pipeline} from 'stream/promises'

const AGENT_JAR_NAME = 'develocity-docker-agent.jar'

/**
 * Downloads the agent jar and verifies its checksum, when it is known.
 */
export async function provideAgentJar(url: string, sha256: string, tempDirectory: string): Promise<string> {
    const directory = fs.mkdtempSync(path.join(tempDirectory, 'develocity-docker-agent-jar-'))
    const jar = await download(url, path.join(directory, AGENT_JAR_NAME))
    if (!sha256) {
        core.warning(
            'No SHA-256 is known for this Develocity Docker agent, so the download is not verified. Set develocity-docker-agent-sha256 to verify it'
        )
        return jar
    }

    const actual = await checksum(jar)
    if (actual !== sha256) {
        fs.rmSync(jar, {force: true})
        throw new Error(
            `The Develocity Docker agent downloaded from ${url} has SHA-256 ${actual}, expected ${sha256}. It was not started`
        )
    }
    core.info('Verified the SHA-256 of the Develocity Docker agent')
    return jar
}

async function download(url: string, destination: string): Promise<string> {
    core.info(`Downloading the Develocity Docker agent from ${url}`)
    return await toolCache.downloadTool(url, destination)
}

async function checksum(file: string): Promise<string> {
    const hash = createHash('sha256')
    await pipeline(fs.createReadStream(file), hash)
    return hash.digest('hex')
}
