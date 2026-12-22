import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  checkLinks,
  extractHeadingsFromMarkdown,
  getMarkdownFiles,
  resolveLink,
} from './checkLinks';

const studyDir = path.resolve(__dirname, '..');
const docsDir = path.resolve(studyDir, 'docs');

function withTempDocs(
  files: Record<string, string>,
  fn: (tmpDocsDir: string) => void
): void {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'spacetime-docs-test-'));
  const tmpDocsDir = path.join(tmpRoot, 'docs');
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(tmpDocsDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, 'utf8');
    }
    fn(tmpDocsDir);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

describe('checkLinks', () => {
  it('validates same-page #fragment links instead of skipping them', () => {
    const navData = {
      items: [{ type: 'page', title: 'Intro', slug: 'intro', path: 'intro.md' }],
    };
    withTempDocs(
      {
        'intro.md': [
          '# Intro',
          '',
          'Valid [section](#details) and broken [missing](#does-not-exist).',
          '',
          '## Details',
        ].join('\n'),
      },
      (tmpDocsDir) => {
        const result = checkLinks({ navData, docsDir: tmpDocsDir, silent: true });
        assert.equal(result.validLinks, 1);
        assert.equal(result.invalidLinks, 1);
        assert.equal(result.totalFragments, 2);
        assert.equal(result.validFragments, 1);
        assert.equal(result.invalidFragments, 1);
        assert.equal(result.brokenLinks.length, 1);
        assert.equal(result.brokenLinks[0].link, '/docs/intro#does-not-exist');
      }
    );
  });

  it('catches malformed double-hash (##fragment) links without double-counting validLinks', () => {
    const navData = {
      items: [{ type: 'page', title: 'SDK', slug: 'sdks/c-sharp', path: 'sdks/c-sharp/index.md' }],
    };
    withTempDocs(
      {
        'sdks/c-sharp/index.md': [
          '# C# SDK',
          '',
          'Broken [IDbContext](##interface-idbcontext) and valid [IDbContext](#interface-idbcontext).',
          '',
          '## Interface `IDbContext`',
        ].join('\n'),
      },
      (tmpDocsDir) => {
        const result = checkLinks({ navData, docsDir: tmpDocsDir, silent: true });
        assert.equal(result.validLinks, 1);
        assert.equal(result.invalidLinks, 1);
        assert.equal(result.totalFragments, 2);
        assert.equal(result.validFragments, 1);
        assert.equal(result.invalidFragments, 1);
        assert.equal(result.brokenLinks.length, 1);
        assert.equal(result.brokenLinks[0].link, '/docs/sdks/c-sharp##interface-idbcontext');
      }
    );
  });

  it('resolves and validates relative links, relative images, and skips site links outside /docs', () => {
    assert.equal(resolveLink('.', '/docs/unity/part-1'), '/docs/unity');
    assert.equal(resolveLink('part-2#setup', '/docs/unity/part-1'), '/docs/unity/part-2#setup');
    assert.equal(
      resolveLink('../../modules/rust/quickstart', '/docs/sdks/c-sharp/quickstart'),
      '/docs/modules/rust/quickstart'
    );
    assert.equal(resolveLink('../../../install', '/docs/sdks/c-sharp/quickstart'), '/install');

    const navData = {
      items: [
        { type: 'page', title: 'Unity', slug: 'unity', path: 'unity/index.md' },
        { type: 'page', title: 'Part 1', slug: 'unity/part-1', path: 'unity/part-1.md' },
        { type: 'page', title: 'Part 2', slug: 'unity/part-2', path: 'unity/part-2.md' },
      ],
    };
    withTempDocs(
      {
        'unity/index.md': '# Unity Overview\n',
        'unity/hero.png': 'fake-png-bytes',
        'unity/part-1.md': [
          '# Part 1',
          'See [overview](.), [part 2](part-2#step), [install](/install), and [relative site](../../install).',
          '![Hero](./hero.png)',
          '![Missing](./missing.png)',
          'Broken [part 99](part-99).',
        ].join('\n'),
        'unity/part-2.md': '# Part 2\n\n## Step\n',
      },
      (tmpDocsDir) => {
        const result = checkLinks({ navData, docsDir: tmpDocsDir, silent: true });
        assert.equal(result.validLinks, 3);
        assert.equal(result.invalidLinks, 2);
        assert.deepEqual(
          result.brokenLinks.map((b) => ({ link: b.link, type: b.type })),
          [
            { link: '/docs/unity/missing.png', type: 'image' },
            { link: '/docs/unity/part-99', type: 'link' },
          ]
        );
      }
    );
  });

  it('validates fragments targeting the /docs root alias (/docs#... and /docs/#...)', () => {
    const navData = {
      items: [
        { type: 'page', title: 'Overview', slug: 'index', path: 'index.md' },
        { type: 'page', title: 'RLS', slug: 'rls', path: 'rls/index.md' },
      ],
    };
    withTempDocs(
      {
        'index.md': '# Overview\n\n## Identity\n',
        'rls/index.md': [
          '# RLS',
          '[Valid slash](/docs/#identity)',
          '[Valid bare](/docs#identity)',
          '[Invalid root frag](/docs/#nonexistent)',
        ].join('\n'),
      },
      (tmpDocsDir) => {
        const result = checkLinks({ navData, docsDir: tmpDocsDir, silent: true });
        assert.equal(result.totalFragments, 3);
        assert.equal(result.validFragments, 2);
        assert.equal(result.invalidFragments, 1);
        assert.equal(result.validLinks, 2);
        assert.equal(result.invalidLinks, 1);
      }
    );
  });

  it('ignores # comments inside fenced code blocks when extracting headings', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'spacetime-headings-test-'));
    const mdFile = path.join(tmpRoot, 'sample.md');
    try {
      fs.writeFileSync(
        mdFile,
        [
          '# Guide',
          '',
          '```sh',
          '# Select',
          '# Our row in character still exists',
          '```',
          '',
          '## Select',
          '### <b>Options:</b>',
          '### [Linked Heading](https://example.com)',
        ].join('\n'),
        'utf8'
      );

      const headings = extractHeadingsFromMarkdown(mdFile);
      assert.deepEqual(headings, ['guide', 'select', 'options', 'linked-heading']);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('passes across all repository documentation files with zero broken links', () => {
    const result = checkLinks({ silent: true });
    assert.equal(result.brokenLinks.length, 0);
    assert.equal(result.invalidLinks, 0);
    assert.equal(result.invalidFragments, 0);
    assert.equal(result.validFragments, result.totalFragments);
    assert.ok(
      result.totalFragments > 600,
      `Expected >600 fragments checked, got ${result.totalFragments}`
    );
  });
});

describe('checkNav.mjs and bsatn/Makefile', () => {
  it('runs checkNav.mjs from study/ with a relative md-list file against docs/nav.js', () => {
    const tmpListName = `.tmp-md-list-${process.pid}.txt`;
    const tmpListPath = path.join(studyDir, tmpListName);
    try {
      const mdRelPaths = getMarkdownFiles(docsDir).map((f) =>
        path.relative(docsDir, f).replace(/\\/g, '/')
      );
      fs.writeFileSync(tmpListPath, mdRelPaths.join('\n') + '\n', 'utf8');

      const stdout = execFileSync(process.execPath, ['scripts/checkNav.mjs', tmpListName], {
        cwd: studyDir,
        encoding: 'utf8',
      });
      assert.match(stdout, /nav list matches filesystem/);

      // Removing a file from the list triggers a non-zero exit for extraInNav
      fs.writeFileSync(tmpListPath, mdRelPaths.slice(1).join('\n') + '\n', 'utf8');
      assert.throws(() => {
        execFileSync(process.execPath, ['scripts/checkNav.mjs', tmpListName], {
          cwd: studyDir,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      });
    } finally {
      fs.rmSync(tmpListPath, { force: true });
    }
  });

  it('resolves default target `all` in bsatn/Makefile to spec.html and spec.pdf', () => {
    const bsatnDir = path.resolve(studyDir, 'bsatn');
    const dryRun = execFileSync('make', ['-n'], {
      cwd: bsatnDir,
      encoding: 'utf8',
    });
    assert.match(dryRun, /spec\.html/);
    assert.match(dryRun, /spec\.pdf/);
  });
});
