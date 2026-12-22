import nock from 'nock'

import {download} from '../src/download'

const MIRROR = 'https://mirror.example.com'

describe('Download of the Develocity npm agent', () => {
    beforeEach(() => {
        nock.disableNetConnect()
    })

    afterEach(() => {
        nock.cleanAll()
        nock.enableNetConnect()
    })

    it('follows a relative redirect with the credentials', async () => {
        nock(MIRROR).get('/agent.tgz').reply(302, undefined, {Location: '/files/agent.tgz'})
        nock(MIRROR).get('/files/agent.tgz').basicAuth({user: 'user', pass: 'pass'}).reply(200, 'content')

        await expect(download('https://user:pass@mirror.example.com/agent.tgz')).resolves.toEqual(
            Buffer.from('content')
        )
    })

    it('does not send the credentials to another server', async () => {
        nock(MIRROR).get('/agent.tgz').reply(302, undefined, {Location: 'https://other.example.com/agent.tgz'})
        nock('https://other.example.com', {badheaders: ['authorization']})
            .get('/agent.tgz')
            .reply(200, 'content')

        await expect(download('https://user:pass@mirror.example.com/agent.tgz')).resolves.toEqual(
            Buffer.from('content')
        )
    })

    it('refuses a redirect from HTTPS to HTTP', async () => {
        nock(MIRROR).get('/agent.tgz').reply(302, undefined, {Location: 'http://mirror.example.com/agent.tgz'})

        await expect(download(`${MIRROR}/agent.tgz`)).rejects.toThrow('redirects from HTTPS to http:')
    })

    it('stops following endless redirects', async () => {
        nock(MIRROR).get('/agent.tgz').times(20).reply(302, undefined, {Location: '/agent.tgz'})

        await expect(download(`${MIRROR}/agent.tgz`)).rejects.toThrow('redirects')
    })

    it('retries a server error', async () => {
        nock(MIRROR).get('/agent.tgz').reply(503)
        nock(MIRROR).get('/agent.tgz').reply(200, 'content')

        await expect(download(`${MIRROR}/agent.tgz`)).resolves.toEqual(Buffer.from('content'))
    })

    it('does not retry a missing package', async () => {
        const missing = nock(MIRROR).get('/agent.tgz').reply(404)

        await expect(download(`${MIRROR}/agent.tgz`)).rejects.toThrow('status 404')

        expect(missing.isDone()).toBe(true)
    })

    it.each(['ftp://mirror.example.com/agent.tgz', 'agent.tgz'])('rejects %s', async url => {
        await expect(download(url)).rejects.toThrow('http(s) URL')
    })
})
