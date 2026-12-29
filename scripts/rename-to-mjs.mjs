import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'

const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
            await walk(path)
        } else if (entry.name.endsWith('.js')) {
            await rename(path, path.slice(0, -3) + '.mjs')
        }
    }
}

await walk('dist')
