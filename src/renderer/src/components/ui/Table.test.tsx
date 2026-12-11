// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Table, cellClass } from './Table'

describe('Table', () => {
  it('wraps a real table in a scroll box with scoped headers', () => {
    const html = renderToStaticMarkup(
      <Table label="Spend">
        <Table.Head>
          <Table.Row>
            <Table.Th>Model</Table.Th>
            <Table.Th num>Cost</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          <Table.Row selected>
            <Table.Th scope="row">Opus</Table.Th>
            <Table.Td num>$1.00</Table.Td>
          </Table.Row>
        </Table.Body>
      </Table>
    )
    expect(html).toContain('<div class="ui-scroll"><table class="ui-table">')
    expect(html).toContain('<caption class="sr-only">Spend</caption>')
    expect(html).toContain('<th scope="col">Model</th>')
    expect(html).toContain('<th scope="col" class="is-num">Cost</th>')
    expect(html).toContain('<th scope="row">Opus</th>')
    expect(html).toContain('<tr class="is-selected">')
    expect(html).toContain('<td class="is-num">$1.00</td>')
  })
  it('numeric class helper', () => {
    expect(cellClass(true)).toBe('is-num')
    expect(cellClass()).toBeUndefined()
  })
})
