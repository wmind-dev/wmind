// “Latest” belongs to Web. Keep the complete, versioned HTML links unless
// GitHub lists a newer stable desktop release with every installer we offer.
const releases = 'https://github.com/woliubang256/wmind/releases'
const api = 'https://api.github.com/repos/woliubang256/wmind/releases?per_page=20'

function desktopDownloads(list, current, files) {
  const ordered = list
    .filter(item => !item.draft && !item.prerelease && /^desktop-v\d+\.\d+\.\d+$/.test(item.tag_name))
    .map(item => ({ version: item.tag_name.slice(9), assets: item.assets }))
    .filter(item => item.version.localeCompare(current, 'en', { numeric: true }) > 0)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))

  for (const { version, assets } of ordered) {
    if (!Array.isArray(assets)) continue
    const uploaded = new Set(assets
      .filter(file => file.state === 'uploaded' && file.size > 0)
      .map(file => file.browser_download_url))
    const urls = files.map(file =>
      `${releases}/download/desktop-v${version}/${file.replace(current, version)}`
    )
    if (urls.every(url => uploaded.has(url))) return { version, urls }
  }
}

async function refreshDownloads() {
  const label = document.querySelector('#release')
  const links = Array.from(document.querySelectorAll('.platforms a'))
  const current = label.href.split('desktop-v').at(-1)
  const files = links.map(link => link.href.split('/').at(-1))
  const response = await fetch(api, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(5500)
  })
  if (!response.ok) return

  const update = desktopDownloads(await response.json(), current, files)
  if (!update) return

  links.forEach((link, i) => { link.href = update.urls[i] })
  label.href = `${releases}/tag/desktop-v${update.version}`
  label.textContent = `桌面版 v${update.version}`
}

if (location.protocol === 'https:') {
  refreshDownloads().catch(() => { /* Offline, unsupported browser or API rate limit: use HTML. */ })
}
