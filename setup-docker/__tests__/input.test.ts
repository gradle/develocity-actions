const {agentDownloadUrl, agentSha256, toSeconds} = await import('../src/input')

describe('Setup Docker inputs', () => {
    describe('agentDownloadUrl', () => {
        it('builds the default URL from the version', () => {
            expect(agentDownloadUrl('', '0.9.0')).toBe(
                'https://develocity-docker-build-agent.gradle.com/develocity-docker-agent-0.9.0.jar'
            )
        })

        it('uses the override as the full URL and ignores the version', () => {
            expect(agentDownloadUrl('https://mirror.example.com/tools/agent.jar?token=abc', '0.9.0')).toBe(
                'https://mirror.example.com/tools/agent.jar?token=abc'
            )
        })
    })

    describe('agentSha256', () => {
        const explicit = 'a'.repeat(64)

        it('knows the checksum of the published versions', () => {
            expect(agentSha256('', '0.9.2', '')).toMatch(/^[0-9a-f]{64}$/)
        })

        it('has none for an unknown version or an override', () => {
            expect(agentSha256('', '99.0.0', '')).toBe('')
            expect(agentSha256('https://mirror.example.com/agent.jar', '0.9.2', '')).toBe('')
        })

        it('prefers the given checksum, whatever its case', () => {
            expect(agentSha256('', '0.9.2', explicit.toUpperCase())).toBe(explicit)
            expect(agentSha256('https://mirror.example.com/agent.jar', '0.9.2', ` ${explicit} `)).toBe(explicit)
        })

        it('rejects a value that is not a SHA-256', () => {
            expect(() => agentSha256('', '0.9.2', 'abc')).toThrow('develocity-docker-agent-sha256')
        })
    })

    describe('toSeconds', () => {
        it('falls back to the default when the input is empty', () => {
            expect(toSeconds('drain-timeout', '', 300)).toBe(300)
        })

        it('accepts 0', () => {
            expect(toSeconds('drain-timeout', '0', 300)).toBe(0)
        })

        it('falls back to the default for a value that is not a whole number of seconds', () => {
            expect(toSeconds('drain-timeout', '5m', 300)).toBe(300)
        })
    })
})
