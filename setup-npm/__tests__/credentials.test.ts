import {jest} from '@jest/globals'

const setSecret = jest.fn<(secret: string) => void>()

jest.unstable_mockModule('@actions/core', () => ({setSecret}))

const {parseUrlOverride} = await import('../src/credentials')

describe('parseUrlOverride', () => {
    function masked(): string[] {
        return setSecret.mock.calls.map(([secret]) => secret)
    }

    it.each([
        ['a password', 'https://user:p%40ss@example.com/a.tgz', ['user:p%40ss', 'p%40ss', 'p@ss']],
        ['a token as the user name', 'https://to%2Fken@example.com/a.tgz', ['to%2Fken:', 'to%2Fken', 'to/ken']],
        ['a token with a placeholder', 'https://to%2Fken:x@example.com/a.tgz', ['to%2Fken:x', 'to%2Fken', 'to/ken']]
    ])('masks %s, encoded and decoded', (_name, url, secrets) => {
        const override = parseUrlOverride(url)

        expect(override.url).toBe('https://example.com/a.tgz')
        expect(override.displayUrl).toBe('https://example.com/a.tgz')
        expect(masked()).toEqual(secrets)
    })

    it('sends the credentials decoded', () => {
        const {headers} = parseUrlOverride('https://us%40er:p%2Fss@example.com/a.tgz')

        expect(headers).toEqual({authorization: `Basic ${Buffer.from('us@er:p/ss').toString('base64')}`})
    })

    it('masks the secrets in the query string, and only logs the URL without it', () => {
        const url = 'https://example.com/a.tgz?repository=releases&X-Amz-SignedHeaders=host&token=abc%2Fde=&sig=xyz123'

        expect(parseUrlOverride(url)).toEqual({url, displayUrl: 'https://example.com/a.tgz', headers: {}})
        expect(masked()).toEqual(['abc%2Fde=', 'abc/de=', 'xyz123'])
    })

    it.each(['/', '#', '?'])('rejects credentials with an unencoded %s without revealing them', character => {
        const url = `https://user:pa${character}ss@example.com/a.tgz`

        expect(() => parseUrlOverride(url)).toThrow(/^The URL override is not valid[^@]*$/)
    })

    it.each(['https://example.com/a.tgz', '/path/to/a.tgz', ''])('leaves "%s" alone', value => {
        expect(parseUrlOverride(value)).toEqual({url: value, displayUrl: value, headers: {}})
        expect(masked()).toEqual([])
    })
})
