import {jest} from '@jest/globals'
import {createHash} from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

const URL = 'https://agent.example.com/agent.jar'
const CONTENT = 'the agent'
const SHA256 = createHash('sha256').update(CONTENT).digest('hex')

const downloadTool = jest.fn<(url: string, destination: string) => Promise<string>>()

jest.unstable_mockModule('@actions/tool-cache', () => ({downloadTool}))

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

    beforeEach(() => {
        temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-docker-jar-'))
        jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
        downloads(CONTENT)
    })

    afterEach(() => {
        jest.restoreAllMocks()
        fs.rmSync(temp, {recursive: true, force: true})
    })

    it('downloads and verifies the jar', async () => {
        const jar = await provideAgentJar(URL, SHA256, temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
    })

    it('rejects and removes a download that does not match', async () => {
        downloads('tampered')

        await expect(provideAgentJar(URL, SHA256, temp)).rejects.toThrow(`expected ${SHA256}`)

        const [, destination] = downloadTool.mock.calls[0]
        expect(fs.existsSync(destination)).toBe(false)
    })

    it('provides a jar without a known checksum unverified', async () => {
        const jar = await provideAgentJar(URL, '', temp)

        expect(fs.readFileSync(jar, 'utf-8')).toBe(CONTENT)
    })
})
