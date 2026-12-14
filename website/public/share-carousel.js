;(function () {
  const carousel = document.querySelector('.share-carousel')
  if (!carousel || !CSS.supports('selector(fieldset:has(input:checked))')) return
  const choices = Array.from(carousel.querySelectorAll('input[name="share-example"]'))
  const rotation = carousel.querySelector('.share-rotation')
  if (choices.length < 2 || !rotation) return

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let paused = false
  let hovered = carousel.matches(':hover')
  let inView = !('IntersectionObserver' in window)
  let timer
  const mayRotate = () => !paused && !hovered && !motion.matches && !document.hidden &&
    inView && !carousel.matches(':focus-within')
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
  const motionChanged = () => {
    rotation.hidden = motion.matches
    schedule()
  }
  rotation.addEventListener('click', () => {
    paused = !paused
    rotation.textContent = paused ? rotation.dataset.resume : rotation.dataset.pause
    schedule()
  })
  carousel.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return
    hovered = true
    schedule()
  })
  carousel.addEventListener('pointerleave', event => {
    if (event.pointerType === 'touch') return
    hovered = false
    schedule()
  })
  carousel.addEventListener('focusin', schedule)
  carousel.addEventListener('focusout', () => queueMicrotask(schedule))
  carousel.addEventListener('change', schedule)
  document.addEventListener('visibilitychange', schedule)
  motion.addEventListener('change', motionChanged)

  if ('IntersectionObserver' in window) {
    const threshold = 0.2
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= threshold
      schedule()
    }, { threshold })
    observer.observe(carousel)
  }
  motionChanged()
}())
