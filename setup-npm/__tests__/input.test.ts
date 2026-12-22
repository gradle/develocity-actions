const {agentIntegrity} = await import('../src/input')

const URL = 'https://mirror.example.com/develocity-agent.tgz'
const EXPLICIT = `sha512-${'A'.repeat(86)}==`

describe('Setup npm agent integrity', () => {
    it('knows the integrity of the default version', () => {
        expect(agentIntegrity('', '5.0.0', '')).toMatch(/^sha512-/)
    })

    it('has none for an unknown version or an override', () => {
        expect(agentIntegrity('', 'latest', '')).toBe('')
        expect(agentIntegrity(URL, '5.0.0', '')).toBe('')
    })

    it('prefers the given integrity', () => {
        expect(agentIntegrity('', '5.0.0', EXPLICIT)).toBe(EXPLICIT)
        expect(agentIntegrity(URL, '5.0.0', ` ${EXPLICIT} `)).toBe(EXPLICIT)
    })

    it.each(['garbage', 'sha512-abc', 'sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=', 'a'.repeat(128)])(
        'rejects %s, which pacote would ignore or check weakly',
        integrity => {
            expect(() => agentIntegrity('', '5.0.0', integrity)).toThrow('develocity-npm-agent-integrity')
        }
    )
})
