import {jest} from '@jest/globals'
import {createHash} from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

const URL = 'https://agent.example.com/agent.jar'
const CONTENT = 'the agent'
const SHA256 = createHash('sha256').update(CONTENT).digest('hex')

const downloadTool = jest.fn<(url: string, destination: string) => Promise<string>>()
const isFeatureAvailable = jest.fn<() => boolean>()
const restoreCache = jest.fn<(paths: string[], key: string) => Promise<string | undefined>>()
const saveCache = jest.fn<(paths: string[], key: string) => Promise<number>>()

jest.unstable_mockModule('@actions/tool-cache', () => ({downloadTool}))
jest.unstable_mockModule('@actions/cache', () => ({isFeatureAvailable, restoreCache, saveCache}))

const {provideAgentJar} = await import('../src/jar')

function write(file: string, content: string): void {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, content)
}

describe('Develocity Docker agent jar', () => {
    let temp: string

    function downloads(content: string): void {
        downloadTool.mockImplementation(async (_url, destination) => {
            // As the real one does
            if (fs.existsSync(destination)) {
                throw new Error(`Destination file path ${destination} already exists`)
            }
            write(destination, content)
            return destination
        })
    }

    function cacheHolds(content: string): void {
        restoreCache.mockImplementation(async ([file], key) => {
            write(file, content)
            return key
        })
    }

    beforeEach(() => {
        temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-docker-jar-'))
        jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
        isFeatureAvailable.mockReturnValue(true)
        restoreCache.mockResolvedValue(undefined)
        saveCache.mockResolvedValue(1)
        downloads(CONTENT)
    })

    afterEach(() => {
        jest.restoreAllMocks()
        fs.rmSync(temp, {recursive: true, force: true})
    })

    it('downloads, verifies and caches the jar on a cache miss', async () => {
        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
        expect(saveCache).toHaveBeenCalledWith([jar], `develocity-docker-agent-${SHA256}`)
        expect(restoreCache).toHaveBeenCalledWith([jar], `develocity-docker-agent-${SHA256}`)
    })

    it('uses the cached jar without downloading it', async () => {
        cacheHolds(CONTENT)

        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
        expect(downloadTool).not.toHaveBeenCalled()
        expect(saveCache).not.toHaveBeenCalled()
    })

    it('downloads the jar when the cached one does not match', async () => {
        cacheHolds('tampered')

        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
        expect(downloadTool).toHaveBeenCalledTimes(1)
    })

    it('downloads the jar when the cache library gives up on a partly extracted one', async () => {
        restoreCache.mockImplementation(async ([file]) => {
            write(file, 'the ag')
            return undefined
        })

        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
    })

    it('rejects, removes and does not cache a download that does not match', async () => {
        downloads('tampered')

        await expect(provideAgentJar(URL, SHA256, temp)).rejects.toThrow(`expected ${SHA256}`)

        const [, destination] = downloadTool.mock.calls[0]
        expect(fs.existsSync(destination)).toBe(false)
        expect(saveCache).not.toHaveBeenCalled()
    })

    it('leaves the jar of an earlier setup in the same job untouched', async () => {
        const first = await provideAgentJar(URL, SHA256, temp)
        const second = await provideAgentJar(URL, SHA256, temp)

        expect(second).toBe(first)
        expect(downloadTool).toHaveBeenCalledTimes(1)
        expect(restoreCache).toHaveBeenCalledTimes(1)
    })

    it('neither verifies nor caches a jar without a known checksum', async () => {
        const first = await provideAgentJar(URL, '', temp)
        const second = await provideAgentJar(URL, '', temp)

        expect(second).not.toBe(first)
        expect(restoreCache).not.toHaveBeenCalled()
        expect(saveCache).not.toHaveBeenCalled()
    })

    it('still provides the jar when the cache is unavailable', async () => {
        isFeatureAvailable.mockReturnValue(false)

        await expect(provideAgentJar(URL, SHA256, temp)).resolves.toContain(temp)

        expect(restoreCache).not.toHaveBeenCalled()
        expect(saveCache).not.toHaveBeenCalled()
    })

    it('still provides the jar when the cache fails', async () => {
        restoreCache.mockRejectedValue(new Error('restore failed'))
        saveCache.mockRejectedValue(new Error('save failed'))

        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
    })
})
