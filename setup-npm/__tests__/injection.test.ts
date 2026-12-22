import {jest} from '@jest/globals'
import {execFileSync} from 'child_process'
import {createHash} from 'crypto'
import fs from 'fs'
import nock from 'nock'
import os from 'os'
import path from 'path'

const realIo = await import('@actions/io')

const npm = jest.fn<(args: string[]) => Promise<number>>()

// Only npm is fake
jest.unstable_mockModule('@actions/exec', () => ({
    exec: async (command: string, args: string[]) => (command === 'npm' ? npm(args) : 0)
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

    it('keeps the installed agent when pacote extracts nothing', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', '5,0,0')
        npm.mockResolvedValue(0)

        await expect(installDevelocity()).rejects.toThrow('no package was extracted')

        expect(installedAgent()).toBe('existing')
    })

    it('replaces an agent that comes from a container image', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', 'latest')
        const rename = fs.renameSync
        jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
            if (from === agentDir) {
                throw Object.assign(new Error('cross-device link not permitted'), {code: 'EXDEV'})
            }
            rename(from, to)
        })

        await installDevelocity()

        expect(fs.readdirSync(agentDir)).toEqual(['package.json'])
        expect(installedAgent()).toBe('from pacote')
    })

    it('starts over when another job installs the agent meanwhile', async () => {
        setInput('develocity-npm-agent-version', 'latest')
        const rename = fs.renameSync
        let interfered = false
        jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
            if (to === agentDir && !interfered) {
                interfered = true
                installExistingAgent()
            }
            rename(from, to)
        })

        await installDevelocity()

        expect(interfered).toBe(true)
        expect(fs.readdirSync(agentDir)).toEqual(['package.json'])
    })

    it('restores the installed agent when the new one cannot be moved', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', 'latest')
        const rename = fs.renameSync
        jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
            if (String(from).endsWith(`${path.sep}package`)) {
                throw Object.assign(new Error('not permitted'), {code: 'EPERM'})
            }
            rename(from, to)
        })

        await expect(installDevelocity()).rejects.toThrow('not permitted')

        expect(installedAgent()).toBe('existing')
    })

    it('succeeds when the previous agent cannot be deleted', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-version', 'latest')
        const remove = fs.rmSync
        jest.spyOn(fs, 'rmSync').mockImplementation((target, options) => {
            if (String(target).includes('.develocity-agent-')) {
                throw Object.assign(new Error('directory not empty'), {code: 'ENOTEMPTY'})
            }
            remove(target, options)
        })

        await installDevelocity()

        expect(installedAgent()).toBe('from pacote')
        expect(output).toContain('Could not delete')
    })

    it('makes the agent readable whatever the modes in the package', async () => {
        fs.chmodSync(path.join(location, 'package', 'package.json'), 0o600)
        execFileSync('tar', ['czf', path.join(location, 'agent.tgz'), '-C', location, 'package'])
        tarball = fs.readFileSync(path.join(location, 'agent.tgz'))
        nock(MIRROR).get('/agent.tgz').reply(200, tarball)
        setInput('develocity-npm-agent-url-override', `${MIRROR}/agent.tgz`)
        setInput('develocity-npm-agent-integrity', integrityOf(tarball))

        await installDevelocity()

        expect(fs.statSync(path.join(agentDir, 'package.json')).mode & 0o777).toBe(0o644)
    })

    it.each([
        ['https://user:p%40ss@mirror.example.com/agent.tgz', ['p%40ss', 'p@ss', 'dXNlcjpwQHNz']],
        ['https://to%2Fken@mirror.example.com/agent.tgz', ['to%2Fken', 'to/ken']],
        ['https://to%2Fken:x@mirror.example.com/agent.tgz', ['to%2Fken', 'to/ken', 'to%2Fken:x']]
    ])('masks the credentials of %s', async (override, secrets) => {
        setInput('develocity-npm-agent-url-override', override)

        await installDevelocity()

        const masks = output.split('\n').filter(line => line.startsWith('::add-mask::'))
        for (const secret of secrets) {
            expect(masks).toContain(`::add-mask::${secret.replace('%', '%25')}`)
        }
        expect(masks).not.toContain('::add-mask::x')
        expect(masks).not.toContain('::add-mask::user')
        const log = output.split('\n').filter(line => !line.startsWith('::add-mask::'))
        expect(log.join('\n')).toContain('https://mirror.example.com/agent.tgz')
        expect(log.join('\n')).not.toContain(secrets[0])
    })
})
