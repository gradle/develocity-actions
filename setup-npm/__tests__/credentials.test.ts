import {jest} from '@jest/globals'

const setSecret = jest.fn<(secret: string) => void>()

jest.unstable_mockModule('@actions/core', () => ({setSecret}))

const {maskCredentials} = await import('../src/credentials')

describe('maskCredentials', () => {
    function masked(): string[] {
        return setSecret.mock.calls.map(([secret]) => secret)
    }

    it.each([
        ['a password', 'https://user:p%40ss@example.com/a.tgz', ['user:p%40ss', 'p%40ss', 'p@ss']],
        ['a token as the user name', 'https://to%2Fken@example.com/a.tgz', ['to%2Fken:', 'to%2Fken', 'to/ken']],
        ['a token with a placeholder', 'https://to%2Fken:x@example.com/a.tgz', ['to%2Fken:x', 'to%2Fken', 'to/ken']]
    ])('masks %s, encoded and decoded', (_name, url, secrets) => {
        expect(maskCredentials(url)).toBe('https://example.com/a.tgz')
        expect(masked()).toEqual(secrets)
    })

    it('masks and removes a token in the query string, but does not mask short values', () => {
        expect(maskCredentials('https://user:p%40ss@example.com/a.tgz?v=5.0.0&token=abc%2Fdefgh#part')).toBe(
            'https://example.com/a.tgz'
        )
        expect(masked()).toEqual(['abc%2Fdefgh', 'abc/defgh', 'user:p%40ss', 'p%40ss', 'p@ss'])
    })

    it('removes the query string of a URL without a user', () => {
        expect(maskCredentials('https://example.com/a.tgz?token=abcdefgh')).toBe('https://example.com/a.tgz')
        expect(masked()).toEqual(['abcdefgh'])
    })

    it.each(['/', '#', '?'])('rejects credentials with an unencoded %s without revealing them', character => {
        const url = `https://user:pa${character}ss@example.com/a.tgz`

        expect(() => maskCredentials(url)).toThrow(/^The URL override is not valid[^@]*$/)
    })

    it.each(['https://example.com/a.tgz', '/path/to/a.tgz'])('leaves %s alone', value => {
        expect(maskCredentials(value)).toBe(value)
        expect(masked()).toEqual([])
    })
})
