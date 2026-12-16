import type { ReactElement, ReactNode } from 'react'

/** Class name of a table cell: numbers sit right, mono, tabular. */
export function cellClass(num?: boolean): string | undefined {
  return num ? 'is-num' : undefined
}

/**
 * A table in a horizontal scroll box (min 520 px wide, so a narrow window scrolls instead of squeezing).
 * Compose with `Table.Head`, `Table.Body`, `Table.Row`, `Table.Th` and `Table.Td`, or write the native elements inside
 * `children` with the `ui-table` styles. `label` names the table (a `caption` for assistive technology, visually hidden).
 */
export function Table({ label, children, testId }: { label?: string; children: ReactNode; testId?: string }): ReactElement {
  return (
    <div className="ui-scroll">
      <table className="ui-table" data-testid={testId}>
        {label && <caption className="sr-only">{label}</caption>}
        {children}
      </table>
    </div>
  )
}

/** Column header: a real `th` with `scope="col"`. `num` right-aligns a numeric column. */
function Th({ num, children, scope = 'col' }: { num?: boolean; children?: ReactNode; scope?: 'col' | 'row' }): ReactElement {
  return (
    <th scope={scope} className={cellClass(num)}>
      {children}
    </th>
  )
}

/** Body cell. `num`: right, mono, tabular. */
function Td({ num, children }: { num?: boolean; children?: ReactNode }): ReactElement {
  return <td className={cellClass(num)}>{children}</td>
}

/** A row; `selected` draws the accent wash (and aria-selected is left to the caller's grid role, if any). */
function Tr({ selected, children, testId }: { selected?: boolean; children: ReactNode; testId?: string }): ReactElement {
  return (
    <tr className={selected ? 'is-selected' : undefined} data-testid={testId}>
      {children}
    </tr>
  )
}

Table.Head = function Head({ children }: { children: ReactNode }): ReactElement {
  return <thead>{children}</thead>
}
Table.Body = function Body({ children }: { children: ReactNode }): ReactElement {
  return <tbody>{children}</tbody>
}
Table.Row = Tr
Table.Th = Th
Table.Td = Td
