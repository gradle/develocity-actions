import {jest} from '@jest/globals'
import {spawn, spawnSync} from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Runs start() and stop() against a fake `docker` and a fake JDK whose `java -jar` runs $FAKE_AGENT

jest.unstable_mockModule('@actions/tool-cache', () => ({
    downloadTool: jest.fn(async (_url: string, destination: string) => {
        fs.writeFileSync(destination, 'not a jar')
        return destination
    }),
    extractTar: jest.fn(),
    extractZip: jest.fn()
}))

const {start, stop} = await import('../src/agent')

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-docker-lifecycle-'))
const bin = path.join(fixture, 'bin')
const javaHome = path.join(fixture, 'jdk')
const history = path.join(fixture, 'history.json')
const stateFile = path.join(fixture, 'state')
const started: number[] = []

function executable(file: string, content: string): void {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, content)
    fs.chmodSync(file, 0o755)
}

executable(
    path.join(bin, 'docker'),
    `#!/bin/sh
case "$1 $2" in
  "buildx inspect") echo "Name:          resolved-builder" ;;
  "buildx history") cat "${history}.$BUILDX_BUILDER" 2>/dev/null || cat "${history}" 2>/dev/null ;;
esac
`
)
executable(
    path.join(javaHome, 'bin', 'java'),
    `#!/bin/sh
if [ "$1" = "-version" ]; then echo 'openjdk version "21.0.2" 2024-01-16' >&2; exit 0; fi
exec sh -c "$FAKE_AGENT"
`
)

const configuration = {
    develocityUrl: 'https://develocity.example.com',
    accessKey: '',
    projectId: '',
    agentUrl: 'https://agent.example.com/agent.jar',
    agentSha256: '',
    packageScanEnabled: false,
    allowUntrustedServer: undefined,
    buildxBuilder: '',
    javaHome,
    shutdownTimeoutSeconds: 1
}

/** The values the last start() saved, as the post step would read them. */
function savedState(): Record<string, string> {
    const state: Record<string, string> = {}
    const pattern = /^(.+?)<<(ghadelimiter_[^\n]+)\n([\s\S]*?)\n\2$/gm
    for (const match of fs.readFileSync(stateFile, 'utf-8').matchAll(pattern)) {
        state[match[1]] = match[3]
    }
    return state
}

function restoreState(state: Record<string, string>): void {
    for (const [name, value] of Object.entries(state)) {
        process.env[`STATE_${name}`] = value
    }
}

function waitForExit(pid: number): void {
    spawnSync('sh', ['-c', `while kill -0 ${pid} 2>/dev/null; do sleep 0.1; done`])
}

describe('Develocity Docker agent lifecycle', () => {
    jest.setTimeout(40000)
    let stdout: ReturnType<typeof jest.spyOn>

    function output(): string {
        return stdout.mock.calls.map(([chunk]: unknown[]) => String(chunk)).join('')
    }

    beforeEach(() => {
        process.env['PATH'] = `${bin}${path.delimiter}${process.env['PATH']}`
        process.env['RUNNER_TEMP'] = fixture
        process.env['GITHUB_STATE'] = stateFile
        fs.writeFileSync(stateFile, '')
        fs.writeFileSync(history, '')
        stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true)
    })

    afterEach(() => {
        for (const pid of started.splice(0)) {
            try {
                process.kill(pid, 'SIGKILL')
            } catch {
                // already gone
            }
        }
        jest.restoreAllMocks()
    })

    it('gives each setup its own log and attaches the agent to the builder resolved at start', async () => {
        process.env['FAKE_AGENT'] = 'echo "BUILDX_BUILDER=$BUILDX_BUILDER"; echo "waiting for builds"; sleep 30'

        await start(configuration)
        const first = savedState()
        fs.writeFileSync(stateFile, '')
        await start(configuration)
        const second = savedState()
        started.push(Number(first['develocity-docker-agent-pid']), Number(second['develocity-docker-agent-pid']))

        expect(first['develocity-docker-agent-log']).not.toBe(second['develocity-docker-agent-log'])
        expect(first['develocity-docker-agent-buildx-builder']).toBe('resolved-builder')
        expect(fs.readFileSync(first['develocity-docker-agent-log'], 'utf-8')).toContain(
            'BUILDX_BUILDER=resolved-builder'
        )
    })

    it('warns when the agent runs but cannot watch the builder it was started for', async () => {
        process.env['FAKE_AGENT'] =
            'echo "no Build Scans for builds on the current builder: BuildKit is too old"; echo "waiting for builds"; sleep 30'

        await start(configuration)
        started.push(Number(savedState()['develocity-docker-agent-pid']))

        expect(output()).toContain(
            "::warning::Builds on the buildx builder 'resolved-builder' get no Build Scan: BuildKit is too old"
        )
    })

    it('stops waiting as soon as the agent exits before subscribing', async () => {
        process.env['FAKE_AGENT'] = 'echo "bad configuration"; exit 3'
        const startedAt = Date.now()

        await expect(start(configuration)).rejects.toThrow('exited with 3')

        expect(Date.now() - startedAt).toBeLessThan(10000)
        expect(savedState()['develocity-docker-agent-pid']).toBe('')
    })

    it('stops draining once the agent is gone', async () => {
        const agent = spawn('sh', ['-c', 'exit 0'])
        await new Promise(resolve => agent.once('exit', resolve))
        fs.writeFileSync(
            history,
            '{"completed_at":"2026-10-02T12:00:01Z","created_at":"2026-10-02T12:00:00Z","ref":"b/n/new"}\n'
        )
        const log = path.join(fixture, 'dead-agent.log')
        fs.writeFileSync(log, '')
        restoreState({
            'develocity-docker-agent-pid': String(agent.pid),
            'develocity-docker-agent-log': log,
            'develocity-docker-agent-history-baseline': '[]',
            'develocity-docker-agent-buildx-builder': 'resolved-builder'
        })
        const startedAt = Date.now()

        await expect(stop(30, 1)).resolves.toEqual([])

        expect(Date.now() - startedAt).toBeLessThan(5000)
    })

    describe('when the agent watches every builder', () => {
        const refs = path.join(fixture, 'buildx', 'refs')
        const watching = `echo "watching ${refs} for builds on other buildx builders"; echo "waiting for builds"`
        const agentLog = (): string => process.env['STATE_develocity-docker-agent-log'] as string

        function build(builder: string, ref: string, node = `${builder}0`): void {
            fs.mkdirSync(path.join(refs, builder, node), {recursive: true})
            fs.writeFileSync(path.join(refs, builder, node, ref), '{}')
            const record = {ref: `${builder}/${node}/${ref}`, created_at: '2026-12-22T12:00:00Z', completed_at: 'x'}
            const file = `${history}.${builder}`
            // buildx lists the newest record first
            const older = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
            fs.writeFileSync(file, `${JSON.stringify(record)}\n${older}`)
        }

        function removeBuilder(builder: string): void {
            fs.rmSync(path.join(refs, builder), {recursive: true})
            fs.rmSync(`${history}.${builder}`)
        }

        function logs(...lines: string[]): void {
            fs.appendFileSync(agentLog(), `${lines.join('\n')}\n`)
        }

        const publishes = (scan: string): string =>
            `Build Scan published to Develocity: https://develocity.example.com/s/${scan}`
        const url = (scan: string): string => `https://develocity.example.com/s/${scan}`

        /** Runs start() as a step of its own, and returns the state its post step gets. */
        async function step(overrides: Partial<typeof configuration> = {}): Promise<Record<string, string>> {
            fs.writeFileSync(stateFile, '')
            await start({...configuration, ...overrides})
            const state = savedState()
            started.push(Number(state['develocity-docker-agent-pid']))
            return state
        }

        function enterPostStep(state: Record<string, string>): void {
            for (const name of Object.keys(process.env).filter(key => key.startsWith('STATE_'))) {
                delete process.env[name]
            }
            restoreState(state)
        }

        const pid = (state: Record<string, string>): string => state['develocity-docker-agent-pid']

        beforeEach(() => {
            for (const file of fs
                .readdirSync(fixture)
                .filter(name => /^history\.json\.|\.json(\.accounted)?$/.test(name))) {
                fs.rmSync(path.join(fixture, file))
            }
            fs.rmSync(refs, {recursive: true, force: true})
            fs.writeFileSync(`${history}.resolved-builder`, '')
            process.env['BUILDX_CONFIG'] = path.join(fixture, 'buildx')
            process.env['FAKE_AGENT'] = `${watching}; exec sleep 60`
        })

        afterEach(() => {
            delete process.env['BUILDX_CONFIG']
        })

        it('starts one agent per server and Docker configuration', async () => {
            const first = await step()
            const otherServer = await step({develocityUrl: 'https://other.example.com'})
            process.env['BUILDX_CONFIG'] = path.join(fixture, 'other-buildx')
            const otherConfiguration = await step()
            process.env['BUILDX_CONFIG'] = path.join(fixture, 'buildx')
            const again = await step({buildxBuilder: 'other'})

            expect(new Set([first, otherServer, otherConfiguration].map(pid)).size).toBe(3)
            expect(pid(again)).toBe(pid(first))
        })

        it('starts another agent once the earlier one is gone', async () => {
            const first = await step()
            process.kill(Number(pid(first)), 'SIGKILL')
            // Blocking would keep Node.js from reaping the process, which then still counts as running on macOS
            await new Promise(resolve => setTimeout(resolve, 500))

            expect(pid(await step())).not.toBe(pid(first))
        })

        it('registers the agent before it subscribes', async () => {
            process.env['FAKE_AGENT'] = 'exit 3'
            await expect(step()).rejects.toThrow('exited with 3')

            expect(savedState()['develocity-docker-agent-refs-baseline']).toBe('[]')
            expect(fs.existsSync(savedState()['develocity-docker-agent-record'])).toBe(true)
        })

        it('waits for the builds of every builder', async () => {
            build('other', 'before')
            enterPostStep(await step())
            build('resolved-builder', 'one')
            build('other', 'two')
            logs(publishes('a'))
            setTimeout(() => logs(publishes('b')), 2500)

            await expect(stop(20, 1)).resolves.toEqual([url('a'), url('b')])
            expect(output()).toContain('BuildKit recorded 2 build(s)')
        })

        it('does not wait for a build that never reached BuildKit', async () => {
            enterPostStep(await step())
            build('other', 'one')
            fs.writeFileSync(`${history}.other`, '')

            await stop(20, 1)

            expect(output()).toContain('nothing to drain')
        })

        it('does not wait for a build on a node the agent cannot watch', async () => {
            enterPostStep(await step())
            build('other', 'one', 'other1')
            logs('no Build Scans for builds on builder other node other1: it declares no platform')

            await stop(20, 1)

            expect(output()).toContain('nothing to drain')
        })

        it('waits in the step that reuses the agent, and leaves stopping it to the first step', async () => {
            const first = await step()
            build('other', 'one')
            const second = await step()

            enterPostStep(second)
            logs('publishing builds of builder other node other0 (driver docker-container, endpoint x)')
            setTimeout(() => logs(publishes('a')), 1500)
            await expect(stop(20, 1)).resolves.toBeUndefined()
            expect(fs.readFileSync(agentLog(), 'utf-8')).toContain(url('a'))
            expect(() => process.kill(Number(pid(first)), 0)).not.toThrow()

            // docker/setup-buildx-action removes its builder between the two post steps
            removeBuilder('other')
            build('resolved-builder', 'two')
            enterPostStep(first)
            setTimeout(() => logs(publishes('b')), 1500)
            const startedAt = Date.now()
            await expect(stop(20, 1)).resolves.toEqual([url('a'), url('b')])
            expect(Date.now() - startedAt).toBeLessThan(10000)
        })

        it('waits for the agent to go quiet when a builder was removed with its history', async () => {
            enterPostStep(await step())
            build('other', 'one')
            logs('publishing builds of builder other node other0 (driver docker-container, endpoint x)', publishes('a'))
            removeBuilder('other')
            build('resolved-builder', 'two')
            setTimeout(() => logs(publishes('b')), 3000)

            await expect(stop(25, 1)).resolves.toEqual([url('a'), url('b')])
            expect(output()).toContain("The buildx builder 'other' was removed")
        })
    })

    it('gives the agent longer than its grace period to exit before killing it', async () => {
        const agent = spawn('sh', ['-c', "trap 'sleep 2; exit 0' TERM; while true; do sleep 0.2; done"])
        started.push(agent.pid as number)
        const exit = new Promise<string | null>(resolve => agent.once('exit', (_code, signal) => resolve(signal)))
        const log = path.join(fixture, 'slow-agent.log')
        fs.writeFileSync(log, '')
        restoreState({
            'develocity-docker-agent-pid': String(agent.pid),
            'develocity-docker-agent-log': log,
            'develocity-docker-agent-history-baseline': '[]',
            'develocity-docker-agent-buildx-builder': 'resolved-builder'
        })

        await stop(0, 1)
        waitForExit(agent.pid as number)

        await expect(exit).resolves.toBeNull()
    })
})
