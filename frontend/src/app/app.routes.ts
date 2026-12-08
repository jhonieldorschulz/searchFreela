import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';

const toExplore = (kind: string) => () => inject(Router).createUrlTree(['/explorar'], { queryParams: { kind } });

export const routes: Routes = [
  { path: '', loadComponent: () => import('./features/today/today').then((m) => m.Today), title: 'searchFreela · Hoje' },
  { path: 'importar', loadComponent: () => import('./features/sources/importer').then((m) => m.Importer), title: 'searchFreela · Importar página' },
  { path: 'esteira', loadComponent: () => import('./features/esteira/esteira').then((m) => m.Esteira), title: 'searchFreela · Esteira' },
  { path: 'pipeline', loadComponent: () => import('./features/pipeline/pipeline').then((m) => m.Pipeline), title: 'searchFreela · Pipeline' },
  { path: 'explorar', loadComponent: () => import('./features/explore/explore').then((m) => m.Explore), title: 'searchFreela · Explorar' },
  { path: 'terreno', loadComponent: () => import('./features/terrain/terrain').then((m) => m.Terrain), title: 'searchFreela · Terreno' },
  { path: 'arsenal', loadComponent: () => import('./features/arsenal/arsenal').then((m) => m.Arsenal), title: 'searchFreela · Arsenal' },
  { path: 'fontes', loadComponent: () => import('./features/sources/sources').then((m) => m.Sources), title: 'searchFreela · Fontes' },
  // rotas antigas
  { path: 'freelas', redirectTo: toExplore('freela') },
  { path: 'vagas', redirectTo: toExplore('vaga') },
  { path: 'editais', redirectTo: toExplore('edital') },
  { path: '**', redirectTo: '' },
];
