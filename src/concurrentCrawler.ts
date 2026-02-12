import pLimit from "p-limit";
import { normalizeURL, getURLsFromHTML } from "./crawl";
import { LargeNumberLike } from "node:crypto";

export class ConcurrentCrawler {
    baseURL: string;
    pages: Record<string, number>;
    limit: <T>(fn: () => Promise<T>) => Promise<T>;
    maxPages: number;
    shouldStop: boolean;
    allTasks: Set<Promise<void>>;
    abortController: AbortController;

    constructor(baseURL: string, maxConcurrency: number, maxPages: number) {
        this.baseURL = baseURL;
        this.pages = {};
        this.limit = pLimit(maxConcurrency);
        this.maxPages = maxPages;
        this.shouldStop = false;
        this.allTasks = new Set();
        this.abortController = new AbortController();
    }

    private addPageVisit(normalizedURL: string): boolean {
        if (this.shouldStop == true) return false;
        if (this.pages[normalizedURL]) {
            this.pages[normalizedURL]++;
            return false;
        } else if (Object.keys(this.pages).length > this.maxPages) {
            this.shouldStop = true;
            console.log("Reached maximum number of pages to crawl.");
            this.abortController.abort();
            return false;
        }
        else {
            this.pages[normalizedURL] = 1;
            return true;
        }
    }

    private async getHTML(currentURL: string): Promise<string> {
        return await this.limit(async () => {
            let res;
            try {
                res = await fetch(currentURL, {
                    signal: this.abortController.signal,
                    headers: { "User-Agent": "BootCrawler/1.0" },
                });
            } catch (err) {
                throw new Error(`Got Network error: ${(err as Error).message}`);
            }

            if (res.status > 399) {
                console.log(`Got HTTP error: ${res.status} ${res.statusText}`);
                return '';
            }

            const contentType = res.headers.get("content-type");
            if (!contentType || !contentType.includes("text/html")) {
                console.log(`Got non-HTML response: ${contentType}`);
                return '';
            }

            return res.text();
        });
    }

    private async crawlPage(currentURL: string = this.baseURL): Promise<void> {
        if (this.shouldStop) return;
        const currentURLObj = new URL(currentURL);
        const baseURLObj = new URL(this.baseURL);
        if (currentURLObj.hostname !== baseURLObj.hostname) {
            return;
        }
        
        const normalizedURL = normalizeURL(currentURL);
        
        if (!this.addPageVisit(normalizedURL)) {
            return;
        }
        
        console.log(`crawling ${currentURL}`);
        let html = "";
        try {
            html = await this.getHTML(currentURL) as string;
        } catch (err) {
            console.log(`${(err as Error).message}`);
            return;
        }
        
        const nextURLs = getURLsFromHTML(html, this.baseURL);
        const crawlPromises = nextURLs.map((nextURL) => this.crawlPage(nextURL));
        crawlPromises.forEach((a) => {this.allTasks.add(a)});
        await Promise.all(this.allTasks);
    }

    async crawl(): Promise<Record<string, number>> {
        await this.crawlPage();
        return this.pages;
    }
}

export async function crawlSiteAsync(url: string, maxConcurrency: number = 1, maxPages: number = 3): Promise<Record<string, number>> {
    const crawler = new ConcurrentCrawler(url, maxConcurrency, maxPages);
    return await crawler.crawl();
}