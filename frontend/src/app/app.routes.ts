import { Routes } from '@angular/router';

const dashboard = () => import('./features/dashboard/dashboard').then((m) => m.Dashboard);

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/overview/overview').then((m) => m.Overview), title: 'searchFreela · Visão geral' },
  { path: 'vagas', loadComponent: dashboard, data: { kind: 'vaga' }, title: 'searchFreela · Vagas remotas' },
  { path: 'freelas', loadComponent: dashboard, data: { kind: 'freela' }, title: 'searchFreela · Jobs freelance' },
  { path: 'editais', loadComponent: dashboard, data: { kind: 'edital' }, title: 'searchFreela · Editais' },
  { path: 'fontes', loadComponent: () => import('./features/sources/sources').then((m) => m.Sources), title: 'searchFreela · Fontes' },
  { path: '**', redirectTo: '' },
];
