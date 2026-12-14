import {jest} from '@jest/globals'

const mockListFilesSync = jest.fn<(dir: string, recursive?: boolean) => string[]>()

jest.unstable_mockModule('../../src/utils/files', () => ({
    listFilesSync: mockListFilesSync
}))

function setupFiles(files: string[]): void {
    mockListFilesSync.mockReturnValue(files)
}

const mockedPrNumber = 4242

const mockReader = {
    get(): string {
        return mockedPrNumber.toString()
    }
}

jest.unstable_mockModule('properties-reader', () => ({
    default: jest.fn(() => mockReader)
}))

const {loadJobMetadata} = await import('../../src/metadata/load')
const {BuildToolType} = await import('../../src/buildTool/common')

describe('load', () => {
    afterEach(() => {
        jest.resetAllMocks()
    })

    it('Load build scan metadata succeeds', async () => {
        // given
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42/previous/abcdef/metadata.txt',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghijkl/metadata.txt'
        ])

        // when
        const buildScanData = await loadJobMetadata(BuildToolType.MAVEN, 'buildScanMetadataDir')

        // then
        expect(buildScanData?.builds).toHaveLength(2)
        expect(buildScanData?.prNumber).toBe(mockedPrNumber)
    })

    it('Load build scan metadata does nothing without metadata file', async () => {
        // given
        setupFiles([])

        // when
        const buildScanData = await loadJobMetadata(BuildToolType.MAVEN, 'buildScanMetadataDir')

        // then
        expect(buildScanData?.builds).toBeUndefined()
        expect(buildScanData?.prNumber).toBeUndefined()
    })
})
