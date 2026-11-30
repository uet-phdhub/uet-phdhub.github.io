import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Columns3, Rows3 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { cn } from './cn';

function hideOnClass(hideOn?: 'sm' | 'md' | 'lg' | 'xl'): string {
  if (hideOn === 'sm') return 'hidden sm:table-cell';
  if (hideOn === 'md') return 'hidden md:table-cell';
  if (hideOn === 'lg') return 'hidden lg:table-cell';
  if (hideOn === 'xl') return 'hidden xl:table-cell';
  return '';
}

export function DataTable<TData>({
  data,
  columns,
  loading = false,
  emptyTitle = 'Không có dữ liệu',
  emptyAction,
  onRowClick,
  toolbarLeft,
  toolbarRight,
  initialColumnVisibility = {},
  pageSize = 25,
  allowDensityToggle = true,
}: {
  data: TData[];
  columns: ColumnDef<TData, any>[];
  loading?: boolean;
  emptyTitle?: string;
  emptyAction?: ReactNode;
  onRowClick?: (row: TData) => void;
  toolbarLeft?: ReactNode;
  toolbarRight?: ReactNode;
  initialColumnVisibility?: VisibilityState;
  pageSize?: number;
  allowDensityToggle?: boolean;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(initialColumnVisibility);
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem('uet_table_density') === 'compact';
    } catch {
      return false;
    }
  });

  const toggleCompact = () => {
    setCompact((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('uet_table_density', next ? 'compact' : 'comfortable');
      } catch {}
      return next;
    });
  };

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const hideableCols = table.getAllLeafColumns().filter((c) => c.getCanHide());
  const { pageIndex, pageSize: currentSize } = table.getState().pagination;
  const totalRows = data.length;
  const startRow = totalRows === 0 ? 0 : pageIndex * currentSize + 1;
  const endRow = Math.min(totalRows, (pageIndex + 1) * currentSize);
  const visibleLeafCols = table.getVisibleLeafColumns();

  return (
    <div className="bg-white border border-slate-200 rounded-lg">
      {(toolbarLeft || toolbarRight || hideableCols.length > 0) && (
        <div className="px-3 sm:px-4 py-3 border-b border-slate-200 flex flex-wrap items-end sm:items-center justify-between gap-2 bg-white rounded-t-lg">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">{toolbarLeft}</div>
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {toolbarRight}
            {allowDensityToggle && (
              <button
                type="button"
                onClick={toggleCompact}
                className={cn(
                  'hidden sm:inline-flex h-9 px-2.5 rounded-md border text-[13px] font-medium items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#034ea1]/40',
                  compact
                    ? 'border-[#034ea1]/40 bg-[#eff5fc] text-[#034ea1]'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                )}
                title={compact ? 'Chuyển sang mật độ thoáng' : 'Chuyển sang mật độ gọn (xem nhiều dòng hơn)'}
              >
                <Rows3 size={14} className={compact ? 'text-[#034ea1]' : 'text-slate-500'} />
                <span className="hidden md:inline">{compact ? 'Gọn' : 'Thoáng'}</span>
              </button>
            )}
            {hideableCols.length > 0 && (
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-[13px] font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#034ea1]/40"
                    title="Chọn cột hiển thị"
                  >
                    <Columns3 size={14} className="text-slate-500" />
                    <span>Cột</span>
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={6}
                    className="z-50 min-w-[190px] rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
                  >
                    {hideableCols.map((col) => (
                      <DropdownMenu.CheckboxItem
                        key={col.id}
                        checked={col.getIsVisible()}
                        onCheckedChange={(v) => col.toggleVisibility(Boolean(v))}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-slate-700 rounded hover:bg-slate-100 cursor-pointer outline-none"
                      >
                        <span className="truncate">{String(col.columnDef.meta?.label || col.id)}</span>
                        {col.getIsVisible() && <Check size={13} className="text-[#034ea1] shrink-0" />}
                      </DropdownMenu.CheckboxItem>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className={cn('uet-table', compact && 'uet-table--compact')}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const hideCls = hideOnClass(header.column.columnDef.meta?.hideOn);
                  return (
                    <th
                      key={header.id}
                      className={cn(
                        'px-3 sm:px-4 py-3',
                        hideCls,
                        canSort && 'cursor-pointer select-none hover:text-slate-900',
                        header.column.columnDef.meta?.align === 'right' && 'text-right'
                      )}
                      onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                    >
                      <span
                        className={cn(
                          'inline-flex items-center gap-1',
                          header.column.columnDef.meta?.align === 'right' && 'justify-end'
                        )}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === 'asc' && <ArrowUp size={12} className="text-[#034ea1]" />}
                        {sorted === 'desc' && <ArrowDown size={12} className="text-[#034ea1]" />}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }).map((_, rIdx) => (
                <tr key={`sk-${rIdx}`}>
                  {visibleLeafCols.map((col, cIdx) => (
                    <td key={col.id} className={cn('px-4 py-3.5', hideOnClass(col.columnDef.meta?.hideOn))}>
                      <div
                        className="uet-skeleton h-3.5"
                        style={{ width: cIdx === 0 ? '72px' : cIdx === 1 ? '140px' : cIdx === 2 ? '85%' : '68px' }}
                      />
                    </td>
                  ))}
                </tr>
              ))
            ) : table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={visibleLeafCols.length} className="px-4 py-12 text-center">
                  <p className="text-sm text-slate-600">{emptyTitle}</p>
                  {emptyAction && <div className="mt-3 flex justify-center">{emptyAction}</div>}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn(onRowClick && 'cursor-pointer')}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      className={cn(
                        'px-3 sm:px-4 py-3',
                        hideOnClass(cell.column.columnDef.meta?.hideOn),
                        cell.column.columnDef.meta?.align === 'right' && 'text-right'
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalRows > 0 && (
        <div className="px-4 py-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="tabular">
            Hiển thị <strong className="font-medium text-slate-800">{startRow}–{endRow}</strong> / {totalRows}
          </span>
          {table.getPageCount() > 1 && (
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.previousPage()}
                aria-label="Trang trước"
              >
                <ChevronLeft size={14} />
              </Button>
              <span className="px-2 tabular font-medium text-slate-700">
                {pageIndex + 1} / {table.getPageCount()}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={!table.getCanNextPage()}
                onClick={() => table.nextPage()}
                aria-label="Trang sau"
              >
                <ChevronRight size={14} />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    label?: string;
    align?: 'left' | 'right' | 'center';
    hideOn?: 'sm' | 'md' | 'lg' | 'xl';
  }
}
