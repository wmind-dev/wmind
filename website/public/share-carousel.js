;(function () {
  const carousel = document.querySelector('.share-carousel')
  if (!carousel || !CSS.supports('selector(fieldset:has(input:checked))')) return
  const choices = Array.from(carousel.querySelectorAll('input[name="share-example"]'))
  if (choices.length < 2) return

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let hovered = matchMedia('(hover: hover)').matches && carousel.matches(':hover')
  let inView = !('IntersectionObserver' in window)
  let timer
  // Touch and mouse selection may leave a radio focused; only visible
  // keyboard/assistive focus should keep that interaction from rotating.
  const mayRotate = () => !hovered && !motion.matches && !document.hidden &&
    inView && !carousel.matches(':has(:focus-visible)')
  const schedule = () => {
    clearTimeout(timer)
    if (!mayRotate()) return
    timer = setTimeout(() => {
      if (!mayRotate()) return
      const index = choices.findIndex(choice => choice.checked)
      choices[(index + 1) % choices.length].checked = true
      schedule()
    }, 6000)
  }
  carousel.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return
    hovered = true
    schedule()
  })
  carousel.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse') return
    hovered = false
    schedule()
  })
  carousel.addEventListener('focusin', schedule)
  carousel.addEventListener('focusout', () => queueMicrotask(schedule))
  carousel.addEventListener('keydown', schedule)
  carousel.addEventListener('change', schedule)
  document.addEventListener('visibilitychange', schedule)
  motion.addEventListener('change', schedule)

  if ('IntersectionObserver' in window) {
    const threshold = 0.2
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= threshold
      schedule()
    }, { threshold })
    observer.observe(carousel)
  }
  schedule()
}())
