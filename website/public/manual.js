;(function () {
  const contents = document.querySelector('.manual-contents')
  if (!contents) return
  contents.addEventListener('click', event => {
    const link = event.target.closest?.('a[href^="#"]')
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const heading = document.getElementById(link.hash.slice(1))?.querySelector('h2')
    if (!heading) return
    contents.open = false
    // Leave navigation and history to the real fragment link, then transfer
    // keyboard/screen-reader focus without moving the browser's scroll target.
    requestAnimationFrame(() => {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    })
  })
}())
