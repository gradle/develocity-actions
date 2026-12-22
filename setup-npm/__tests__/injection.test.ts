import {jest} from '@jest/globals'
import {execFileSync} from 'child_process'
import {createHash} from 'crypto'
import fs from 'fs'
import nock from 'nock'
import os from 'os'
import path from 'path'

const realExec = await import('@actions/exec')
const realIo = await import('@actions/io')

const npm = jest.fn<(args: string[]) => Promise<number>>()

// Only npm is fake, so that packages are really extracted
jest.unstable_mockModule('@actions/exec', () => ({
    exec: async (command: string, args: string[], options: object) => {
        if (command === 'npm') {
            return npm(args)
        }
        return command.startsWith('/fake/') ? 0 : realExec.exec(command, args, options)
    }
}))
jest.unstable_mockModule('@actions/io', () => ({...realIo, which: async (binary: string) => `/fake/${binary}`}))

const {installDevelocity} = await import('../src/injection')

const MIRROR = 'https://mirror.example.com'

function integrityOf(content: Buffer): string {
    return `sha512-${createHash('sha512').update(content).digest('base64')}`
}

describe('Develocity npm agent installation', () => {
    let location: string
    let agentDir: string
    let tarball: Buffer
    let output: string

    function setInput(name: string, value: string): void {
        process.env[`INPUT_${name.toUpperCase()}`] = value
    }

    function installedAgent(): string {
        return fs.readFileSync(path.join(agentDir, 'package.json'), 'utf-8')
    }

    function installExistingAgent(): void {
        fs.mkdirSync(agentDir, {recursive: true})
        fs.writeFileSync(path.join(agentDir, 'package.json'), 'existing')
        fs.writeFileSync(path.join(agentDir, 'only-in-existing.js'), '')
    }

    beforeEach(() => {
        for (const key of Object.keys(process.env).filter(k => k.startsWith('INPUT_'))) {
            delete process.env[key]
        }
        location = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-npm-injection-'))
        agentDir = path.join(location, 'lib', '@gradle-tech', 'develocity-agent')

        fs.mkdirSync(path.join(location, 'package'))
        fs.writeFileSync(path.join(location, 'package', 'package.json'), 'new')
        execFileSync('tar', ['czf', path.join(location, 'agent.tgz'), '-C', location, 'package'])
        tarball = fs.readFileSync(path.join(location, 'agent.tgz'))

        process.env['GITHUB_ENV'] = path.join(location, 'env')
        process.env['GITHUB_PATH'] = path.join(location, 'path')
        fs.writeFileSync(process.env['GITHUB_ENV'], '')
        fs.writeFileSync(process.env['GITHUB_PATH'], '')
        output = ''
        jest.spyOn(process.stdout, 'write').mockImplementation(chunk => {
            output += chunk
            return true
        })
        nock.disableNetConnect()
        npm.mockImplementation(async args => {
            fs.writeFileSync(path.join(args[args.length - 1], 'package.json'), 'from pacote')
            return 0
        })
        setInput('develocity-injection-enabled', 'true')
        setInput('develocity-npm-agent-install-location', path.join(location, 'lib'))
    })

    afterEach(() => {
        jest.restoreAllMocks()
        nock.cleanAll()
        nock.enableNetConnect()
        delete process.env['GITHUB_ENV']
        delete process.env['GITHUB_PATH']
        fs.rmSync(location, {recursive: true, force: true})
    })

    it('verifies the default version', async () => {
        nock('https://registry.npmjs.org')
            .get('/@gradle-tech/develocity-agent/-/develocity-agent-5.0.0.tgz')
            .reply(200, tarball)

        await expect(installDevelocity()).rejects.toThrow(`integrity ${integrityOf(tarball)}, expected sha512-4WOt0q`)

        expect(npm).not.toHaveBeenCalled()
    })

    it('installs a verified version from the registry without pacote', async () => {
        nock('https://registry.npmjs.org')
            .get('/@gradle-tech/develocity-agent/-/develocity-agent-9.9.9.tgz')
            .reply(200, tarball)
        setInput('develocity-npm-agent-version', '9.9.9')
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await installDevelocity()

        expect(installedAgent()).toBe('new')
        expect(npm).not.toHaveBeenCalled()
        expect(output).not.toContain('::warning::')
    })

    it('verifies the package as sent when the server labels it as gzip encoded', async () => {
        nock(MIRROR).get('/agent.tgz').reply(200, tarball, {'Content-Encoding': 'gzip'})
        setInput('develocity-npm-agent-url-override', `${MIRROR}/agent.tgz`)
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await installDevelocity()

        expect(installedAgent()).toBe('new')
    })

    it('sends the credentials of the override', async () => {
        nock(MIRROR).get('/agent.tgz').basicAuth({user: 'us@er', pass: 'pass'}).reply(200, tarball)
        setInput('develocity-npm-agent-url-override', 'https://us%40er:pass@mirror.example.com/agent.tgz')
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await installDevelocity()

        expect(installedAgent()).toBe('new')
    })

    it.each(['latest', '^5.0.0'])('requires an exact version to verify an integrity, not %s', async version => {
        setInput('develocity-npm-agent-version', version)
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await expect(installDevelocity()).rejects.toThrow('requires an exact develocity-npm-agent-version')
    })

    it.each([
        ['develocity-npm-agent-version', 'latest'],
        ['develocity-npm-agent-url-override', `${MIRROR}/agent.tgz`]
    ])('installs with pacote and a warning when %s leaves the integrity unknown', async (name, value) => {
        setInput(name, value)

        await installDevelocity()

        expect(installedAgent()).toBe('from pacote')
        expect(output).toContain('::warning::No integrity is known')
    })

    it('replaces an installed agent completely', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', 'latest')

        await installDevelocity()

        expect(fs.readdirSync(agentDir)).toEqual(['package.json'])
        expect(fs.readdirSync(path.dirname(agentDir))).toEqual(['develocity-agent'])
    })

    it('keeps the installed agent when the package is rejected', async () => {
        installExistingAgent()
        nock(MIRROR).get('/agent.tgz').reply(200, 'tampered')
        setInput('develocity-npm-agent-url-override', `${MIRROR}/agent.tgz`)
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await expect(installDevelocity()).rejects.toThrow('the package has integrity')

        expect(installedAgent()).toBe('existing')
        expect(fs.readdirSync(path.dirname(agentDir))).toEqual(['develocity-agent'])
    })

    it('keeps the installed agent out of reach of pacote until it succeeds', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', 'latest')
        npm.mockImplementation(async args => {
            fs.writeFileSync(path.join(args[args.length - 1], 'package.json'), 'partial')
            expect(installedAgent()).toBe('existing')
            throw new Error('registry unreachable')
        })

        await expect(installDevelocity()).rejects.toThrow('registry unreachable')

        expect(installedAgent()).toBe('existing')
    })

    it('leaves nothing behind when the first installation fails', async () => {
        setInput('develocity-npm-agent-version', 'latest')
        npm.mockRejectedValue(new Error('registry unreachable'))

        await expect(installDevelocity()).rejects.toThrow('registry unreachable')

        expect(fs.readdirSync(path.dirname(agentDir))).toEqual([])
        expect(fs.readFileSync(path.join(location, 'path'), 'utf-8')).toBe('')
    })
})
