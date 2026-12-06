import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdtemp, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

const [installerPath, outputPath] = process.argv.slice(2)
if (!installerPath || !outputPath || process.argv.length !== 4) {
  throw new Error('Usage: node scripts/stage-release-update.mjs <signed NSIS installer> <new directory>')
}

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))
const { version } = await readJson('../package.json')
const config = await readJson('../src-tauri/tauri.conf.json')
if (!/^\d+\.\d+\.\d+$/.test(version) || config.version !== version) {
  throw new Error('Expected matching stable package and Tauri versions.')
}

const canonicalName = `UnixGram-Desktop-${version}-x64-setup.exe`
if (![canonicalName, `UnixGram Desktop_${version}_x64-setup.exe`].includes(basename(installerPath))) {
  throw new Error('Expected the x64 NSIS installer for this version.')
}

if (process.platform !== 'win32') {
  throw new Error('Stage the Windows release on Windows so its installer version can be verified.')
}

const signature = (await readFile(`${installerPath}.sig`, 'utf8')).trim()
const [, rawSignature, trustedLine, rawGlobalSignature] =
  Buffer.from(signature, 'base64').toString('utf8').trimEnd().split(/\r?\n/)
const packet = Buffer.from(rawSignature ?? '', 'base64')
const commentPrefix = 'trusted comment: '
const comment = trustedLine?.startsWith(commentPrefix) ? trustedLine.slice(commentPrefix.length) : ''
const [, encodedKey] = Buffer.from(config.plugins.updater.pubkey, 'base64').toString('utf8').trimEnd().split(/\r?\n/)
const keyPacket = Buffer.from(encodedKey ?? '', 'base64')
if (packet.length !== 74 || packet.toString('ascii', 0, 2) !== 'ED'
  || keyPacket.length !== 42 || keyPacket.toString('ascii', 0, 2) !== 'Ed'
  || !packet.subarray(2, 10).equals(keyPacket.subarray(2, 10))
  || !comment.split('\t').includes(`version:${version}`)) {
  throw new Error('The updater signature must use the configured public key and bind the release version.')
}

const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), keyPacket.subarray(10)]),
  format: 'der',
  type: 'spki',
})
const fileSignature = packet.subarray(10)
const signedComment = Buffer.concat([fileSignature, Buffer.from(comment)])
if (!verify(null, signedComment, publicKey, Buffer.from(rawGlobalSignature ?? '', 'base64'))) {
  throw new Error('The updater signed comment is invalid.')
}

const destination = resolve(outputPath)
const existing = await lstat(destination, { throwIfNoEntry: false }).catch((error) => {
  if (error.code !== 'ENOENT') throw error
  return undefined
})
if (existing) throw new Error('Choose a new staging directory.')
const staging = await mkdtemp(join(dirname(destination), `.${basename(destination)}-`))
const stagedNames = [canonicalName, `${canonicalName}.sig`, 'latest.json', 'SHA256SUMS.txt']
try {
  const stagedInstaller = join(staging, canonicalName)
  await copyFile(installerPath, stagedInstaller)
  const productVersion = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    '(Get-Item -LiteralPath $env:UNIXGRAM_RELEASE_INSTALLER).VersionInfo.ProductVersion',
  ], {
    encoding: 'utf8',
    env: { ...process.env, UNIXGRAM_RELEASE_INSTALLER: stagedInstaller },
    windowsHide: true,
  }).trim()
  if (productVersion !== version) {
    throw new Error('The Windows installer product version does not match the release.')
  }
  const digest = createHash('blake2b512')
  const sha256 = createHash('sha256')
  for await (const chunk of createReadStream(stagedInstaller)) {
    digest.update(chunk)
    sha256.update(chunk)
  }
  if (!verify(null, digest.digest(), publicKey, fileSignature)) {
    throw new Error('The updater signature does not match the installer bytes.')
  }
  const manifest = {
    version,
    pub_date: new Date().toISOString(),
    platforms: {
      'windows-x86_64': {
        signature,
        url: `https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v${version}/${canonicalName}`,
      },
    },
  }
  await writeFile(join(staging, `${canonicalName}.sig`), `${signature}\n`)
  await writeFile(join(staging, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await writeFile(join(staging, 'SHA256SUMS.txt'), `${sha256.digest('hex')}  ${canonicalName}\n`)
  await rename(staging, destination)
  console.log(`Verified and staged the signed updater files in ${destination}`)
} finally {
  for (const name of stagedNames) await rm(join(staging, name), { force: true })
  await rmdir(staging).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
}
