The existing platform admin workspace was absent from root development startup and production deployment. This completes #163's scaffold integration while retaining the JWT/MFA login, platform-admin guard, typed platform API client, tenant search/subscription badges, and tenant detail/config tools already in deploy.

- Admin uses isolated React 18, Mantine 7, TanStack Query, React Router and TypeScript/Vite; web keeps its existing React version.
- Root development starts admin at 5300 alongside web/API. Turborepo builds all four supported build workspaces, with shared types built before API/web.
- CI validates admin tests, lint and production build. Production workflow saves a build artifact and publishes a separate nginx HTTPS virtual host with SPA fallback and same-origin API proxy.
- No backend authorization rules or migrations changed.

Validation: 32 admin tests passed; 3 platform-admin backend tests passed; admin production TypeScript/Vite build and lint passed; Turborepo admin build passed; local /tenants returned HTTP 200; git diff --check passed.

Deployment prerequisite: production has no ADMIN_HOSTNAME variable configured. DNS, certificate provisioning and ADMIN_HOSTNAME must be supplied before live subdomain deployment can succeed. The existing production workflow releases main; merging to deploy alone does not promote production. See docs/ADMIN_DEPLOYMENT.md. Live deployment has not been claimed or verified.

Refs #163, #150.
