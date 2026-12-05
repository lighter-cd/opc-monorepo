// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * Example: Login workflow end-to-end test.
 *
 * Verifies that a user can log in through the UI and is redirected
 * to the correct dashboard based on their role.
 */

const BASE_URL = process.env.BASE_URL || 'http://localhost:8080';

test.describe('Login Workflow', () => {
    test('should log in as admin and reach the admin dashboard', async ({ page }) => {
        // Navigate to the login page
        await page.goto(BASE_URL + '/login');

        // Verify login page elements are present
        await expect(page.locator('#username')).toBeVisible();
        await expect(page.locator('#password')).toBeVisible();
        await expect(page.locator('#loginBtn')).toBeVisible();

        // Fill in credentials
        await page.fill('#username', 'admin');
        await page.fill('#password', 'Admin@12345');

        // Click the login button
        await page.click('#loginBtn');

        // Wait for navigation to complete — expect redirect to admin dashboard
        await page.waitForURL('**/admin/dashboard**', { timeout: 10000 });

        // Assert we landed on the admin dashboard
        await expect(page).toHaveURL(/\/admin\/dashboard/);

        // Verify dashboard content is rendered
        await expect(page.locator('.tp-page-content')).toBeVisible();
    });

    test('should reject invalid credentials and show error', async ({ page }) => {
        await page.goto(BASE_URL + '/login');

        // Fill in wrong credentials
        await page.fill('#username', 'admin');
        await page.fill('#password', 'wrong_password');

        // Click login
        await page.click('#loginBtn');

        // Should remain on login page and show an error
        await expect(page).toHaveURL(/\/login/);
        // Error message should be visible (layer.msg or inline error)
        await expect(page.locator('.layui-layer-content, .login-error, .tp-error'))
            .toBeVisible({ timeout: 5000 });
    });
});
