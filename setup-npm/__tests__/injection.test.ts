import {jest} from '@jest/globals'
import {execFileSync} from 'child_process'
import {createHash} from 'crypto'
import fs from 'fs'
import http from 'http'
import type {AddressInfo} from 'net'
import os from 'os'
import pacote from 'pacote'
import path from 'path'

jest.unstable_mockModule('@actions/exec', () => ({exec: async () => 0}))
jest.unstable_mockModule('@actions/io', () => ({which: async (binary: string) => `/fake/${binary}`}))

const {installAgent} = await import('../src/agent')
const {installDevelocity} = await import('../src/injection')

const WRONG_INTEGRITY = `sha512-${'A'.repeat(86)}==`

describe('Develocity npm agent installation', () => {
    let location: string
    let agentDir: string
    let integrity: string
    let output: string
    let server: http.Server
    let url: string
    let respond: (response: http.ServerResponse) => void

    function setInput(name: string, value: string): void {
        process.env[`INPUT_${name.toUpperCase()}`] = value
    }

    function installedAgent(): string {
        return JSON.parse(fs.readFileSync(path.join(agentDir, 'package.json'), 'utf-8')).version
    }

    function installExistingAgent(): void {
        fs.mkdirSync(agentDir, {recursive: true})
        fs.writeFileSync(path.join(agentDir, 'package.json'), '{"version": "1.0.0"}')
        fs.writeFileSync(path.join(agentDir, 'only-in-existing.js'), '')
    }

    beforeEach(async () => {
        for (const key of Object.keys(process.env).filter(k => k.startsWith('INPUT_'))) {
            delete process.env[key]
        }
        location = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-npm-injection-'))
        agentDir = path.join(location, 'lib', '@gradle-tech', 'develocity-agent')

        fs.mkdirSync(path.join(location, 'package'))
        fs.writeFileSync(path.join(location, 'package', 'package.json'), '{"name": "agent", "version": "2.0.0"}')
        execFileSync('tar', ['czf', path.join(location, 'agent.tgz'), '-C', location, 'package'], {
            // Keeps macOS from adding metadata files
            env: {...process.env, COPYFILE_DISABLE: '1'}
        })
        const tarball = fs.readFileSync(path.join(location, 'agent.tgz'))
        integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`

        respond = response => response.end(tarball)
        server = http.createServer((_request, response) => respond(response))
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/agent.tgz`

        fs.mkdirSync(path.join(location, 'temp'))
        process.env['RUNNER_TEMP'] = path.join(location, 'temp')
        process.env['GITHUB_ENV'] = path.join(location, 'env')
        process.env['GITHUB_PATH'] = path.join(location, 'path')
        fs.writeFileSync(process.env['GITHUB_ENV'], '')
        fs.writeFileSync(process.env['GITHUB_PATH'], '')
        output = ''
        jest.spyOn(process.stdout, 'write').mockImplementation(chunk => {
            output += chunk
            return true
        })
        setInput('develocity-injection-enabled', 'true')
        setInput('develocity-npm-agent-install-location', path.join(location, 'lib'))
        setInput('develocity-npm-agent-url-override', url)
    })

    afterEach(async () => {
        jest.restoreAllMocks()
        delete process.env['RUNNER_TEMP']
        delete process.env['GITHUB_ENV']
        delete process.env['GITHUB_PATH']
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
        fs.rmSync(location, {recursive: true, force: true})
    })

    it('installs a verified agent, replacing the installed one', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-integrity', integrity)

        await installDevelocity()

        expect(installedAgent()).toBe('2.0.0')
        expect(fs.readdirSync(agentDir)).toEqual(['package.json'])
        expect(fs.readdirSync(path.join(location, 'temp'))).toEqual([])
        expect(output).not.toContain('::warning::')
    })

    it('installs with a warning when the integrity is unknown', async () => {
        await installDevelocity()

        expect(installedAgent()).toBe('2.0.0')
        expect(output).toContain('::warning::No integrity is known')
    })

    it('keeps the installed agent when the integrity does not match', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-integrity', WRONG_INTEGRITY)

        await expect(installDevelocity()).rejects.toThrow('could not download the package')

        expect(installedAgent()).toBe('1.0.0')
        expect(fs.existsSync(path.join(agentDir, 'only-in-existing.js'))).toBe(true)
        expect(fs.readFileSync(path.join(location, 'path'), 'utf-8')).toBe('')
        expect(fs.readdirSync(path.join(location, 'temp'))).toEqual([])
    })

    it('keeps the installed agent when the server sends something else than a package', async () => {
        installExistingAgent()
        respond = response => response.end('<html>Log in</html>')
        const extract = jest.spyOn(pacote, 'extract')

        await expect(installDevelocity()).rejects.toThrow('Failed to install Develocity npm agent')

        expect(installedAgent()).toBe('1.0.0')
        expect(extract).toHaveBeenCalledTimes(1)
    })

    it('fails on a version that is not valid', async () => {
        installExistingAgent()
        setInput('develocity-npm-agent-url-override', '')
        setInput('develocity-npm-agent-version', '5,0,0')

        await expect(installDevelocity()).rejects.toThrow('Invalid tag name')

        expect(installedAgent()).toBe('1.0.0')
    })

    it.each([
        ['drops', (response: http.ServerResponse) => void response.destroy()],
        ['stalls', () => undefined]
    ])('fails when the connection %s during the download', async (_name, behaviour) => {
        installExistingAgent()
        respond = response => {
            response.writeHead(200, {'Content-Length': 1000})
            response.write('abc', () => behaviour(response))
        }

        await expect(installAgent({urlOverride: url, version: '', integrity}, agentDir, 500)).rejects.toThrow()

        expect(installedAgent()).toBe('1.0.0')
    })

    it('extracts again when another job disturbs the extraction', async () => {
        const extract = pacote.extract
        let disturbed = false
        jest.spyOn(pacote, 'extract').mockImplementation(async (spec, destination, options) => {
            if (destination === agentDir && !disturbed) {
                disturbed = true
                throw new Error('ENOTEMPTY')
            }
            return extract(spec, destination, options)
        })

        await installDevelocity()

        expect(disturbed).toBe(true)
        expect(installedAgent()).toBe('2.0.0')
    })

    it('does not touch an installed agent that is already the right one', async () => {
        await installDevelocity()
        const extract = jest.spyOn(pacote, 'extract')

        await installDevelocity()

        expect(extract.mock.calls.map(([, destination]) => destination)).not.toContain(agentDir)
        expect(installedAgent()).toBe('2.0.0')
    })

    it('replaces an installed agent that has a node_modules directory', async () => {
        installExistingAgent()
        fs.mkdirSync(path.join(agentDir, 'node_modules', 'foo'), {recursive: true})
        fs.writeFileSync(path.join(agentDir, 'node_modules', 'foo', 'package.json'), '{}')

        await installDevelocity()

        expect(installedAgent()).toBe('2.0.0')
        expect(fs.existsSync(path.join(agentDir, 'only-in-existing.js'))).toBe(false)
    })

    it('repairs an installed agent that is incomplete', async () => {
        await installDevelocity()
        fs.rmSync(path.join(agentDir, 'package.json'))

        await installDevelocity()

        expect(installedAgent()).toBe('2.0.0')
    })

    it('succeeds when the temporary files cannot be deleted', async () => {
        jest.spyOn(fs, 'rmSync').mockImplementationOnce(() => {
            throw new Error('ENOTEMPTY')
        })

        await installDevelocity()

        expect(installedAgent()).toBe('2.0.0')
        expect(output).toContain('Could not delete')
    })

    it.each([
        ['credentials', (value: string) => value.replace('http://', 'http://user:SECRET@')],
        ['credentials with an unencoded slash', (value: string) => value.replace('http://', 'http://user:12/SECRET@')],
        ['credentials that make it invalid', (value: string) => value.replace('http://', 'http://user:a/SECRET@')],
        ['a token in the query string', (value: string) => `${value}?jwt=SECRET`]
    ])('does not log an override with %s when the download fails', async (_name, override) => {
        respond = response => response.writeHead(403).end()
        setInput('develocity-npm-agent-url-override', override(url))

        const error = await installDevelocity().catch(e => e)

        expect(String(error)).toMatch(/could not download the package from the overridden URL \(\w+\)$/)
        expect(output + error).not.toMatch(/SECRET/i)
    })

    it('sends the credentials of the override, but not to another origin after a redirect', async () => {
        const authorizations: (string | undefined)[] = []
        let targetHeaders = ''
        const target = http.createServer((request, response) => {
            authorizations.push(request.headers.authorization)
            targetHeaders = JSON.stringify(request.headers)
            sendPackage(response)
        })
        const sendPackage = respond
        await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve))
        server.on('request', request => authorizations.push(request.headers.authorization))
        respond = response =>
            response
                .writeHead(302, {location: `http://127.0.0.1:${(target.address() as AddressInfo).port}/agent.tgz`})
                .end()
        setInput('develocity-npm-agent-url-override', url.replace('http://', 'http://user:SECRET@'))

        try {
            await installDevelocity()
        } finally {
            target.closeAllConnections()
            await new Promise(resolve => target.close(resolve))
        }

        expect(authorizations).toEqual([`Basic ${Buffer.from('user:SECRET').toString('base64')}`, undefined])
        expect(targetHeaders).not.toContain('SECRET')
        expect(installedAgent()).toBe('2.0.0')
        expect(output).not.toContain('SECRET')
    })
})
