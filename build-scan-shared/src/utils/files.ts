import fs from 'fs'
import path from 'path'

/**
 * Absolute paths of the regular files in dir, sorted, including the files of its subdirectories when recursive is set.
 * Returns an empty list when dir does not exist. Symbolic links to files are listed, symbolic links to directories
 * are not followed, so a link cycle cannot make the walk loop.
 */
export function listFilesSync(dir: string, recursive = false): string[] {
    const rootDir = path.resolve(dir)
    if (!fs.existsSync(rootDir)) {
        return []
    }

    const files: string[] = []
    const walk = (currentDir: string): void => {
        for (const entry of fs.readdirSync(currentDir, {withFileTypes: true})) {
            const entryPath = path.join(currentDir, entry.name)
            if (entry.isDirectory()) {
                if (recursive) {
                    walk(entryPath)
                }
            } else if (entry.isFile() || (entry.isSymbolicLink() && isFile(entryPath))) {
                files.push(entryPath)
            }
        }
    }
    walk(rootDir)
    return files.sort()
}

function isFile(filePath: string): boolean {
    try {
        return fs.statSync(filePath).isFile()
    } catch {
        // broken link
        return false
    }
}
