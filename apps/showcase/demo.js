const table = document.querySelector('#trace')
const choice = document.querySelector('#scenario')
const next = document.querySelector('#next')
const status = document.querySelector('#result')
let index = 0

function render() {
  for (const group of table.tBodies) group.hidden = group.id !== choice.value
  const rows = Array.from(table.tBodies.namedItem(choice.value).rows).slice(1)
  for (const row of rows) row.removeAttribute('aria-current')
  const row = rows[index]
  row.setAttribute('aria-current', 'step')
  status.textContent = [row.cells[0].textContent, row.cells[1].textContent].join(' — ')
  next.textContent = rows[index + 1] ? 'Next step →' : 'Restart ↺'
}
choice.addEventListener('change', () => {
  index = 0
  render()
})
next.addEventListener('click', () => {
  index = (index + 1) % (table.tBodies.namedItem(choice.value).rows.length - 1)
  render()
})
render()
document.querySelector('#controls').hidden = false
