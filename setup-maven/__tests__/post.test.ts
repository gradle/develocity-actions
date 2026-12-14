import {jest} from '@jest/globals'

process.env['RUNNER_TEMP'] = '/tmp'

const mockListFilesSync = jest.fn<(dir: string, recursive?: boolean) => string[]>()

jest.unstable_mockModule('../../build-scan-shared/src/utils/files', () => ({
    listFilesSync: mockListFilesSync
}))

function setupFiles(files: string[]): void {
    mockListFilesSync.mockReturnValue(files)
}

const mockUploadArtifact = jest.fn()

jest.unstable_mockModule('@actions/artifact', () => ({
    DefaultArtifactClient: jest.fn().mockImplementation(() => ({
        uploadArtifact: mockUploadArtifact
    }))
}))

const mockDumpSummary = jest.fn()

jest.unstable_mockModule('../../build-scan-shared/src/summary/dump', () => ({
    dump: mockDumpSummary
}))

const {run} = await import('../src/post')
await import('@actions/artifact')

describe('Post Setup Maven', () => {
    afterEach(() => {
        jest.clearAllMocks()
    })

    it('Post-execution with build scan succeeds', async () => {
        // Given
        setupFiles(['/tmp/maven-build-scan-data/build-scan-data/foo.scan'])

        // when
        await run()

        // then
        expect(mockUploadArtifact).toHaveBeenCalled()
        expect(mockDumpSummary).toHaveBeenCalled()
    })

    it('Post-execution without build scan does not upload artifact', async () => {
        // Given
        setupFiles([])

        // when
        await run()

        // then
        expect(mockUploadArtifact).not.toHaveBeenCalled()
        expect(mockDumpSummary).toHaveBeenCalled()
    })
})
