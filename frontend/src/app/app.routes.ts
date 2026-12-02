import { Routes } from '@angular/router';

const section = () => import('./features/dashboard/dashboard').then((m) => m.Dashboard);

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/dashboard/overview').then((m) => m.Overview), title: 'searchFreela · Painel' },
  { path: 'vagas', loadComponent: section, data: { kind: 'vaga' }, title: 'searchFreela · Vagas remotas' },
  { path: 'editais', loadComponent: section, data: { kind: 'edital' }, title: 'searchFreela · Editais' },
  { path: 'freelas', loadComponent: section, data: { kind: 'freela' }, title: 'searchFreela · Jobs freelance' },
  { path: 'fontes', loadComponent: () => import('./features/sources/sources').then((m) => m.Sources), title: 'searchFreela · Fontes' },
  { path: '**', redirectTo: '' },
];
