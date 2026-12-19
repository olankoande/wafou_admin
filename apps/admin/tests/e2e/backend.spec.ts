import { createHmac } from 'node:crypto';
import { test, expect } from '@playwright/test';

// Parcours réel contre le backend WAFOU (base de test) : connexion, activation de la MFA, session, listes, reconnexion avec code.
// Variables : WAFOU_ADMIN_EMAIL / WAFOU_ADMIN_PASSWORD (administrateur sans MFA au départ). Backend lancé avec ADMIN_REQUIRE_MFA=true.
const base32 = (s: string) => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))); };
const totp = (secret: string, offset = 0) => {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = createHmac('sha1', base32(secret)).update(counter).digest(); const o = h[h.length - 1]! & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
};
const email = process.env.WAFOU_ADMIN_EMAIL, password = process.env.WAFOU_ADMIN_PASSWORD;
test.skip(!email || !password, 'Identifiants de test requis dans l\'environnement');

test('connexion, activation de la MFA, navigation, déconnexion, reconnexion avec code', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Adresse email').fill(email!);
  await page.getByLabel('Mot de passe').fill(password!);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();

  // Le serveur exige la MFA : activation guidée.
  await expect(page.getByRole('heading', { name: 'Activer la vérification en deux étapes' })).toBeVisible({ timeout: 20000 });
  const secret = (await page.locator('code').first().textContent())!.trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await page.getByLabel('Code').fill(totp(secret));
  await page.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByRole('heading', { name: 'Codes de secours' })).toBeVisible();
  expect(await page.locator('li').count()).toBe(10);
  await page.getByRole('button', { name: "J'ai conservé mes codes" }).click();

  // Accès administrateur accordé : tableau de bord et listes alimentés par le backend.
  await expect(page.getByRole('heading', { name: "Votre activité, en un coup d'oeil." })).toBeVisible({ timeout: 20000 });
  await page.getByRole('menuitem', { name: 'Utilisateurs', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  await page.getByRole('menuitem', { name: 'Services', exact: true }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await page.screenshot({ path: 'test-results/backend-services.png', fullPage: true });

  // Déconnexion puis reconnexion : le second facteur est demandé.
  await page.getByRole('button', { name: 'Profile', exact: true }).or(page.getByRole('button', { name: 'Profil', exact: true })).click();
  await page.getByRole('menuitem', { name: /Déconnexion|Log out/ }).click();
  await expect(page.getByLabel('Adresse email')).toBeVisible();
  await page.getByLabel('Adresse email').fill(email!);
  await page.getByLabel('Mot de passe').fill(password!);
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Vérification en deux étapes' })).toBeVisible({ timeout: 20000 });
  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Vérifier' }).click();
  await expect(page.getByText('Code invalide ou expiré')).toBeVisible();
  // Un code déjà utilisé est refusé (anti-rejeu) : on présente celui du pas de temps suivant, accepté par la fenêtre du serveur.
  await page.getByLabel('Code').fill(totp(secret, 1));
  await page.getByRole('button', { name: 'Vérifier' }).click();
  await expect(page.getByRole('heading', { name: "Votre activité, en un coup d'oeil." })).toBeVisible({ timeout: 20000 });
});
