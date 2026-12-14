import {jest} from '@jest/globals'

const mockListFilesSync = jest.fn<(dir: string, recursive?: boolean) => string[]>()

jest.unstable_mockModule('../../src/utils/files', () => ({
    listFilesSync: mockListFilesSync
}))

function setupFiles(files: string[]): void {
    mockListFilesSync.mockReturnValue(files)
}

const mockExecOutput = jest.fn<() => Promise<object>>()

jest.unstable_mockModule('@actions/exec', () => ({
    getExecOutput: mockExecOutput
}))

jest.unstable_mockModule('../../src/utils/io', () => ({
    existsSync: jest.fn().mockReturnValue(true),
    writeContentToFileSync: jest.fn()
}))

process.env['RUNNER_TEMP'] = '/tmp'

const {mavenBuildTool} = await import('../../src/buildTool/maven')

describe('publish', () => {
    let createPublisherProjectMock: any
    let createPluginDescriptorMock: any

    beforeEach(() => {
        createPublisherProjectMock = jest.spyOn(mavenBuildTool, 'createPublisherProjectStructure').mockReturnValue()
        createPluginDescriptorMock = jest
            .spyOn(mavenBuildTool, 'createPluginDescriptorFileWithCurrentVersion')
            .mockReturnValue()
    })

    afterEach(() => {
        jest.clearAllMocks()
    })

    it('Publish build scan succeeds', async () => {
        // given
        mockExecOutput
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Java 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Maven 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Build Successful'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Build Successful'}))
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42/previous/abcdef/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghijkl/scan.scan'
        ])

        // when
        await mavenBuildTool.buildScanPublish()

        // then
        expect(createPublisherProjectMock).toHaveBeenCalledTimes(1)
        expect(createPluginDescriptorMock).toHaveBeenCalledTimes(2)
        expect(mockExecOutput).toHaveBeenCalledTimes(4)
    })

    it('Publish build scan throws an error when java command fails', async () => {
        // given
        mockExecOutput.mockReturnValueOnce(Promise.resolve({stderr: 'java not found', exitCode: 1, stdout: ''}))
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42/previous/abcdef/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghijkl/scan.scan'
        ])

        // when / then
        await expect(async () => mavenBuildTool.buildScanPublish()).rejects.toThrow(Error)
    })

    it('Publish build scan throws an error when maven version command fails', async () => {
        // given
        mockExecOutput
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Java 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: 'mvn not found', exitCode: 1, stdout: ''}))
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42/previous/abcdef/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghijkl/scan.scan'
        ])

        // when / then
        await expect(async () => mavenBuildTool.buildScanPublish()).rejects.toThrow(Error)
    })

    it('Publish build scan succeeds when maven publish command fails', async () => {
        // given
        mockExecOutput
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Java 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Maven 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: 'mvn publication failed', exitCode: 1, stdout: ''}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Build Scan published'}))
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42/previous/abcdef/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghijkl/scan.scan'
        ])

        // when / then
        await mavenBuildTool.buildScanPublish()

        // then
        expect(createPublisherProjectMock).toHaveBeenCalledTimes(1)
        expect(createPluginDescriptorMock).toHaveBeenCalledTimes(2)
        expect(mockExecOutput).toHaveBeenCalledTimes(4)
    })

    it('Publish build scan skips scan dumps with an unexpected version or build id', async () => {
        // given
        mockExecOutput
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Java 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Maven 1.0'}))
            .mockReturnValueOnce(Promise.resolve({stderr: '', exitCode: 0, stdout: 'Build Successful'}))
        setupFiles([
            '/home/foo/.m2/build-scan-data/1.42</version></extension><extension><groupId>unknown</groupId><artifactId>unknown</artifactId><version>1/previous/abcdef/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/ghi<jkl/scan.scan',
            '/home/foo/.m2/build-scan-data/1.42/previous/mnopqr/scan.scan'
        ])

        // when
        await mavenBuildTool.buildScanPublish()

        // then
        expect(createPluginDescriptorMock).toHaveBeenCalledTimes(1)
        expect(createPluginDescriptorMock).toHaveBeenCalledWith('1.42')
        expect(mockExecOutput).toHaveBeenCalledTimes(3)
    })
})
