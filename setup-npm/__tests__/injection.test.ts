import {jest} from '@jest/globals'
import fs from 'fs'
import os from 'os'
import path from 'path'

const exec = jest.fn<(command: string, args: string[]) => Promise<number>>()

jest.unstable_mockModule('@actions/exec', () => ({exec}))
jest.unstable_mockModule('@actions/io', () => ({which: jest.fn(async (binary: string) => `/usr/bin/${binary}`)}))

const {installDevelocity} = await import('../src/injection')

const INTEGRITY = `sha512-${'A'.repeat(86)}==`

describe('Develocity npm agent installation', () => {
    let location: string
    let output: string

    function setInput(name: string, value: string): void {
        process.env[`INPUT_${name.toUpperCase()}`] = value
    }

    function pacoteArguments(): string[] {
        return exec.mock.calls.find(([, args]) => args.includes('extract'))?.[1] ?? []
    }

    beforeEach(() => {
        for (const key of Object.keys(process.env).filter(k => k.startsWith('INPUT_'))) {
            delete process.env[key]
        }
        location = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-npm-injection-'))
        process.env['GITHUB_ENV'] = path.join(location, 'env')
        process.env['GITHUB_PATH'] = path.join(location, 'path')
        fs.writeFileSync(process.env['GITHUB_ENV'], '')
        fs.writeFileSync(process.env['GITHUB_PATH'], '')
        output = ''
        jest.spyOn(process.stdout, 'write').mockImplementation(chunk => {
            output += chunk
            return true
        })
        exec.mockResolvedValue(0)
        setInput('develocity-injection-enabled', 'true')
        setInput('develocity-npm-agent-install-location', location)
    })

    afterEach(() => {
        jest.restoreAllMocks()
        delete process.env['GITHUB_ENV']
        delete process.env['GITHUB_PATH']
        fs.rmSync(location, {recursive: true, force: true})
    })

    it('has pacote verify the default version', async () => {
        await installDevelocity()

        expect(pacoteArguments()).toContain('@gradle-tech/develocity-agent@5.0.0')
        expect(pacoteArguments()).toContainEqual(expect.stringMatching(/^--integrity=sha512-/))
        expect(output).not.toContain('::warning::')
    })

    it('has pacote verify an override against the given integrity', async () => {
        setInput('develocity-npm-agent-url-override', 'https://mirror.example.com/agent.tgz')
        setInput('develocity-npm-agent-integrity', INTEGRITY)

        await installDevelocity()

        expect(pacoteArguments()).toContain('https://mirror.example.com/agent.tgz')
        expect(pacoteArguments()).toContain(`--integrity=${INTEGRITY}`)
    })

    it.each([
        ['develocity-npm-agent-version', 'latest'],
        ['develocity-npm-agent-url-override', 'https://mirror.example.com/agent.tgz']
    ])('installs with a warning when %s leaves the integrity unknown', async (name, value) => {
        setInput(name, value)

        await installDevelocity()

        expect(pacoteArguments().filter(arg => arg.startsWith('--integrity'))).toEqual([])
        expect(output).toContain('::warning::No integrity is known')
    })

    it('leaves nothing of a rejected package behind', async () => {
        const agentDir = path.join(location, '@gradle-tech', 'develocity-agent')
        exec.mockImplementation(async () => {
            fs.writeFileSync(path.join(agentDir, 'package.json'), '{}')
            throw new Error('EINTEGRITY')
        })

        await expect(installDevelocity()).rejects.toThrow('EINTEGRITY')

        expect(fs.existsSync(agentDir)).toBe(false)
        expect(fs.readFileSync(path.join(location, 'path'), 'utf-8')).toBe('')
    })
})
