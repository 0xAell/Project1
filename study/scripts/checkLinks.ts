import fs from 'fs';
import path from 'path';
import nav from '../nav'; // Import the nav object directly
import GitHubSlugger from 'github-slugger';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { visit } from 'unist-util-visit';

export type BrokenLink = {
  file: string;
  link: string;
  type: 'image' | 'link';
  line: number;
};

export type CheckLinksResult = {
  brokenLinks: BrokenLink[];
  totalFiles: number;
  totalLinks: number;
  validLinks: number;
  invalidLinks: number;
  totalFragments: number;
  validFragments: number;
  invalidFragments: number;
};

export type CheckLinksOptions = {
  navData?: { items: any[] };
  docsDir?: string;
  silent?: boolean;
};

// Function to map slugs to file paths from nav.ts
export function extractSlugToPathMap(
  navData: { items: any[] },
  docsDir: string = path.resolve(__dirname, '../docs')
): Map<string, string> {
  const slugToPath = new Map<string, string>();

  function traverseNav(items: any[]): void {
    items.forEach((item) => {
      if (item.type === 'page' && item.slug && item.path) {
        const resolvedPath = path.resolve(docsDir, item.path);
        slugToPath.set(`/docs/${item.slug}`, resolvedPath);
      } else if (item.type === 'section' && item.items) {
        traverseNav(item.items); // Recursively traverse sections
      }
    });
  }

  traverseNav(navData.items);

  // Alias /docs to /docs/index so root links and root fragments (/docs#...) resolve properly
  const rootIndexPath = slugToPath.get('/docs/index');
  if (rootIndexPath) {
    slugToPath.set('/docs', rootIndexPath);
  }

  return slugToPath;
}

// Function to assert that all files in slugToPath exist
export function validatePathsExist(slugToPath: Map<string, string>): void {
  slugToPath.forEach((filePath, slug) => {
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath} (Referenced by slug: ${slug})`);
    }
  });
}

// Function to extract links and images from markdown files with line numbers
export function extractLinksAndImagesFromMarkdown(
  filePath: string
): { link: string; type: 'image' | 'link'; line: number }[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const tree = unified().use(remarkParse).parse(content);

  const results: { link: string; type: 'image' | 'link'; line: number }[] = [];

  visit(tree, ['link', 'image', 'definition'], (node: any) => {
    const link = node.url;
    const line = node.position?.start?.line ?? 0;
    if (link) {
      results.push({ link, type: node.type === 'image' ? 'image' : 'link', line });
    }
  });

  return results;
}

// Function to resolve relative and fragment links using slugs
export function resolveLink(link: string, currentSlug: string): string {
  if (link.startsWith('#')) {
    // If the link is a fragment, resolve it to the current slug
    return `${currentSlug}${link}`;
  }

  if (link.startsWith('/')) {
    // Absolute links are returned as-is
    return link;
  }

  // Split fragment and query before resolving relative paths
  const hashIndex = link.indexOf('#');
  const beforeHash = hashIndex === -1 ? link : link.slice(0, hashIndex);
  const hashSuffix = hashIndex === -1 ? '' : link.slice(hashIndex);

  const queryIndex = beforeHash.indexOf('?');
  const relPath = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const querySuffix = queryIndex === -1 ? '' : beforeHash.slice(queryIndex);

  const normalizedCurrentSlug = currentSlug
    ? currentSlug.startsWith('/')
      ? currentSlug
      : `/docs/${currentSlug}`
    : '/docs/index';

  if (!relPath) {
    return `${normalizedCurrentSlug}${querySuffix}${hashSuffix}`;
  }

  // Resolve relative links based on slug directory using POSIX URL semantics
  const currentSlugDir = path.posix.dirname(normalizedCurrentSlug);
  const resolvedSlug = path.posix.normalize(
    path.posix.join(currentSlugDir, relPath.replace(/\\/g, '/'))
  );
  return `${resolvedSlug}${querySuffix}${hashSuffix}`;
}

// Function to check if the links in .md files match the slugs in nav.ts and validate fragments/images
export function checkLinks(options: CheckLinksOptions = {}): CheckLinksResult {
  const navData = options.navData ?? nav;
  const docsDir = options.docsDir ? path.resolve(options.docsDir) : path.resolve(__dirname, '../docs');
  const docsParentDir = path.dirname(docsDir);
  const log = options.silent ? () => {} : console.log;
  const logError = options.silent ? () => {} : console.error;

  const brokenLinks: BrokenLink[] = [];
  let totalFiles = 0;
  let totalLinks = 0;
  let validLinks = 0;
  let invalidLinks = 0;
  let totalFragments = 0;
  let validFragments = 0;
  let invalidFragments = 0;

  // Extract the slug-to-path mapping from nav.ts
  const slugToPath = extractSlugToPathMap(navData, docsDir);

  // Validate that all paths in slugToPath exist
  validatePathsExist(slugToPath);

  const canonicalPageCount = slugToPath.has('/docs') ? slugToPath.size - 1 : slugToPath.size;
  log(`Validated ${canonicalPageCount} paths from nav.ts`);

  // Reverse map from file path to canonical slug for current file resolution
  const pathToSlug = new Map<string, string>();
  slugToPath.forEach((filePath, slug) => {
    if (!pathToSlug.has(filePath)) {
      pathToSlug.set(filePath, slug);
    }
  });

  // Cache extracted headings per markdown file
  const headingsCache = new Map<string, string[]>();

  // Get all .md files to check
  const mdFiles = getMarkdownFiles(docsDir);

  totalFiles = mdFiles.length;

  mdFiles.forEach((file) => {
    const linksAndImages = extractLinksAndImagesFromMarkdown(file);
    totalLinks += linksAndImages.length;

    const fallbackSlug = `/docs/${path
      .relative(docsDir, file)
      .replace(/\\/g, '/')
      .replace(/\.md$/, '')}`;
    const currentSlug = pathToSlug.get(file) ?? fallbackSlug;

    linksAndImages.forEach(({ link, type, line }) => {
      // Exclude external links (starting with http://, https://, mailto:, //, etc.)
      if (/^([a-z][a-z0-9+.-]*):/i.test(link) || link.startsWith('//')) {
        return; // Skip external links
      }

      // Resolve relative and same-page fragment links before filtering site links
      const resolvedLink = resolveLink(link, currentSlug);

      if (!/^\/docs(?:$|[/?#])/.test(resolvedLink)) {
        return; // Skip non-docs site links (e.g., /install, /#demo)
      }

      if (type === 'image') {
        // Validate image paths
        const [imageLink] = resolvedLink.split(/[?#]/);
        const normalizedLink = imageLink.startsWith('/') ? imageLink.slice(1) : imageLink;
        const imagePath = path.resolve(docsParentDir, normalizedLink);

        if (!fs.existsSync(imagePath) || !fs.lstatSync(imagePath).isFile()) {
          brokenLinks.push({ file, link: resolvedLink, type: 'image', line });
          invalidLinks += 1;
        } else {
          validLinks += 1;
        }
        return;
      }

      // Split the resolved link into base and fragment at the first '#'
      const hashIndex = resolvedLink.indexOf('#');
      const withoutHash = hashIndex === -1 ? resolvedLink : resolvedLink.slice(0, hashIndex);
      const queryIndex = withoutHash.indexOf('?');
      let baseLink = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
      if (baseLink.endsWith('/')) {
        baseLink = baseLink.slice(0, -1);
      }
      const fragment: string | null = hashIndex === -1 ? null : resolvedLink.slice(hashIndex + 1);

      if (fragment !== null) {
        totalFragments += 1;
      }

      // Check if the base link matches a valid slug
      const targetFile = slugToPath.get(baseLink);
      if (!targetFile) {
        brokenLinks.push({ file, link: resolvedLink, type: 'link', line });
        invalidLinks += 1;
        if (fragment !== null) {
          invalidFragments += 1;
        }
        return;
      }

      // Validate the fragment, if present
      if (fragment !== null) {
        let targetHeadings = headingsCache.get(targetFile);
        if (!targetHeadings) {
          targetHeadings = extractHeadingsFromMarkdown(targetFile);
          headingsCache.set(targetFile, targetHeadings);
        }

        if (!targetHeadings.includes(fragment)) {
          brokenLinks.push({ file, link: resolvedLink, type: 'link', line });
          invalidFragments += 1;
          invalidLinks += 1;
          return;
        }

        validFragments += 1;
      }

      validLinks += 1;
    });
  });

  if (brokenLinks.length > 0) {
    logError(`\nFound ${brokenLinks.length} broken links/images:`);
    brokenLinks.forEach(({ file, link, type, line }) => {
      const typeLabel = type === 'image' ? 'Image' : 'Link';
      logError(`${typeLabel}: ${file}:${line}, Path: ${link}`);
    });
  } else {
    log('All links and images are valid!');
  }

  // Print statistics
  log('\n=== Validation Statistics ===');
  log(`Total markdown files processed: ${totalFiles}`);
  log(`Total links/images processed: ${totalLinks}`);
  log(`  Valid: ${validLinks}`);
  log(`  Invalid: ${invalidLinks}`);
  log(`Total links with fragments processed: ${totalFragments}`);
  log(`  Valid links with fragments: ${validFragments}`);
  log(`  Invalid links with fragments: ${invalidFragments}`);
  log('===============================');

  return {
    brokenLinks,
    totalFiles,
    totalLinks,
    validLinks,
    invalidLinks,
    totalFragments,
    validFragments,
    invalidFragments,
  };
}

function extractNodeText(node: any): string {
  if (!node || node.type === 'html') {
    return '';
  }
  if (typeof node.value === 'string') {
    return node.value;
  }
  if (typeof node.alt === 'string') {
    return node.alt;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(extractNodeText).join('');
  }
  return '';
}

// Function to extract headings from a markdown file via remark AST
export function extractHeadingsFromMarkdown(filePath: string): string[] {
  if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
    return []; // Return an empty list if the file does not exist or is not a file
  }

  const fileContent = fs.readFileSync(filePath, 'utf-8');
  const tree = unified().use(remarkParse).parse(fileContent);
  const headings: string[] = [];
  const slugger = new GitHubSlugger();

  visit(tree, 'heading', (node: any) => {
    const heading = extractNodeText(node).trim();
    const slug = slugger.slug(heading);
    headings.push(slug);
  });

  return headings;
}

// Function to get all markdown files recursively
export function getMarkdownFiles(dir: string): string[] {
  let files: string[] = [];
  const items = fs.readdirSync(dir);

  items.forEach((item) => {
    const fullPath = path.join(dir, item);
    const stat = fs.lstatSync(fullPath);

    if (stat.isDirectory()) {
      files = files.concat(getMarkdownFiles(fullPath)); // Recurse into directories
    } else if (fullPath.endsWith('.md')) {
      files.push(fullPath);
    }
  });

  return files;
}

if (require.main === module) {
  const result = checkLinks();
  if (result.brokenLinks.length > 0) {
    process.exit(1); // Exit with an error code if there are broken links
  }
}
