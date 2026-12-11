import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

// Dev-only pages; `import.meta.env.DEV` is false in production builds, so these are tree-shaken out.
const devRoutes: RouteRecordRaw[] = import.meta.env.DEV
  ? [{ path: '/proof', name: 'proof', component: () => import('../pages/ProofPage.vue') }]
  : []

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: () => import('../pages/HomePage.vue') },
    { path: '/build', name: 'build', component: () => import('../pages/BuildPage.vue') },
    { path: '/rules', name: 'rules', component: () => import('../pages/RulesPage.vue') },
    { path: '/changelog', name: 'changelog', component: () => import('../pages/ChangelogPage.vue') },
    { path: '/play/:code?', name: 'play', component: () => import('../pages/PlayPage.vue') },
    { path: '/join', name: 'join', component: () => import('../pages/JoinPage.vue') },
    ...devRoutes,
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior(to) {
    if (to.hash) return { el: to.hash, behavior: 'smooth' }
    return { top: 0 }
  },
})
