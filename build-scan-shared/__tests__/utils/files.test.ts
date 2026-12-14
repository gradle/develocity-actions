import fs from 'fs'
import os from 'os'
import path from 'path'

import * as files from '../../src/utils/files'

describe('listFilesSync', () => {
    let dir: string

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-test-'))
    })

    afterEach(() => {
        fs.rmSync(dir, {recursive: true, force: true})
    })

    function writeFile(relativePath: string): string {
        const filePath = path.join(dir, relativePath)
        fs.mkdirSync(path.dirname(filePath), {recursive: true})
        fs.writeFileSync(filePath, relativePath)
        return filePath
    }

    it('lists the files of the directory only', () => {
        // given
        const metadata = writeFile('abcdef.txt')
        writeFile('nested/ghijkl.txt')

        // when / then
        expect(files.listFilesSync(dir)).toEqual([metadata])
    })

    it('lists the files of the subdirectories when recursive', () => {
        // given
        const first = writeFile('1.42/previous/abcdef/scan.scan')
        const second = writeFile('1.42/previous/ghijkl/scan.scan')
        const metadata = writeFile('metadata.txt')

        // when / then
        expect(files.listFilesSync(dir, true)).toEqual([first, second, metadata])
    })

    it('lists symbolic links to files but not to directories or missing targets', () => {
        // given
        const target = writeFile('target/scan.scan')
        fs.symlinkSync(target, path.join(dir, 'file-link'))
        fs.symlinkSync(path.join(dir, 'target'), path.join(dir, 'dir-link'))
        fs.symlinkSync(path.join(dir, 'missing'), path.join(dir, 'broken-link'))

        // when / then
        expect(files.listFilesSync(dir, true)).toEqual([path.join(dir, 'file-link'), target])
    })

    it('returns absolute paths for a relative directory', () => {
        // given
        const metadata = writeFile('abcdef.txt')

        // when / then
        expect(files.listFilesSync(path.relative(process.cwd(), dir))).toEqual([metadata])
    })

    it('returns no file when the directory does not exist', () => {
        expect(files.listFilesSync(path.join(dir, 'missing'), true)).toEqual([])
    })
})
