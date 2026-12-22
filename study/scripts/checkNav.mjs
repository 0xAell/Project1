#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const defaultNavPath = path.resolve(__dirname, '../docs/nav.js');

export async function loadNav(navFile = defaultNavPath) {
    const source = fs.readFileSync(navFile, 'utf8');
    const dataUrl = `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;
    const mod = await import(dataUrl);
    return mod.default;
}

export function extractPathsFromNav(items) {
    const paths = [];
    for (const item of items) {
        if (item.type === 'page' && item.path) {
            paths.push(item.path);
        } else if (item.type === 'section' && Array.isArray(item.items)) {
            paths.push(...extractPathsFromNav(item.items));
        }
    }
    return paths;
}

export async function checkNav({ mdListPath, navFile = defaultNavPath, cwd = process.cwd() }) {
    const nav = await loadNav(navFile);
    const navPaths = extractPathsFromNav(nav.items);
    const navPathSet = new Set(navPaths);

    const resolvedMdListPath = path.resolve(cwd, mdListPath);
    const expectedMdPaths = fs.readFileSync(resolvedMdListPath, 'utf8')
        .split('\n')
        .map(line => line.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
        .filter(Boolean);
    const expectedPathSet = new Set(expectedMdPaths);

    const missingInNav = expectedMdPaths.filter(p => !navPathSet.has(p));
    const extraInNav = navPaths.filter(p => !expectedPathSet.has(p));

    return {
        ok: missingInNav.length === 0 && extraInNav.length === 0,
        missingInNav,
        extraInNav,
    };
}

const isMain =
    Boolean(process.argv[1]) &&
    fs.existsSync(process.argv[1]) &&
    fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);

if (isMain) {
    const mdListPath = process.argv[2];
    if (!mdListPath) {
        console.error('Usage: node checkNav.mjs <md-list-file>');
        process.exit(1);
    }

    const { ok, missingInNav, extraInNav } = await checkNav({ mdListPath });

    if (missingInNav.length > 0) {
        console.error('❌ These docs are missing from nav:');
        missingInNav.forEach(p => console.error(`- ${p}`));
    }

    if (extraInNav.length > 0) {
        console.error('❌ These docs are listed in nav but not found under docs/:');
        extraInNav.forEach(p => console.error(`- ${p}`));
    }

    if (ok) {
        console.log('✅ nav list matches filesystem.');
    } else {
        process.exit(1);
    }
}
