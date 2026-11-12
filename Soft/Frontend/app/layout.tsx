import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './workspace.css';

export const metadata: Metadata = {
  title: 'Шлаковый режим · Рабочее место',
  description: 'Инженерное рабочее место расчёта доменного шлака'
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="ru"><body>{children}</body></html>;
}
