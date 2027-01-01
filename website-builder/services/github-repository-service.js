const MAX_FILES = 100;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;

class GitHubRepositoryService {
    constructor({ client } = {}) {
        if (!client || typeof client.request !== "function") {
            throw new TypeError("A valid GitHub API client is required.");
        }

        this.client = client;
    }

    validateSegment(value, label) {
        if (
            typeof value !== "string" ||
            !/^[a-zA-Z0-9._-]{1,100}$/.test(value) ||
            value === "." ||
            value === ".."
        ) {
            throw new Error(`Invalid GitHub ${label}.`);
        }

        return value;
    }

    validateFiles(files) {
        if (!Array.isArray(files) || files.length === 0) {
            throw new Error("At least one website file is required.");
        }

        if (files.length > MAX_FILES) {
            throw new Error(`A maximum of ${MAX_FILES} files can be committed.`);
        }

        const seen = new Set();
        let totalBytes = 0;

        return files.map(file => {
            if (!file || typeof file !== "object") {
                throw new Error("Invalid website file entry.");
            }

            const filePath = file.path;
            const content = file.content;

            if (
                typeof filePath !== "string" ||
                !filePath ||
                filePath.length > 240 ||
                filePath.startsWith("/") ||
                filePath.includes("\\") ||
                filePath.includes("\0") ||
                /^[a-zA-Z]:/.test(filePath)
            ) {
                throw new Error("Invalid website file path.");
            }

            const segments = filePath.split("/");

            if (segments.some(segment =>
                !segment ||
                segment === "." ||
                segment === ".." ||
                segment.length > 100
            )) {
                throw new Error("Unsafe website file path.");
            }

            const normalizedPath = filePath.toLowerCase();

            if (seen.has(normalizedPath)) {
                throw new Error("Duplicate website file path.");
            }

            seen.add(normalizedPath);

            if (typeof content !== "string" && !Buffer.isBuffer(content)) {
                throw new Error(`File content must be text or a Buffer: ${filePath}`);
            }

            const bytes = Buffer.isBuffer(content)
                ? content.length
                : Buffer.byteLength(content, "utf8");

            if (Buffer.isBuffer(content) && bytes === 0) {
                throw new Error(`Binary file cannot be empty: ${filePath}`);
            }

            if (bytes > MAX_FILE_BYTES) {
                throw new Error(`File exceeds the 1 MB limit: ${filePath}`);
            }

            totalBytes += bytes;

            if (totalBytes > MAX_TOTAL_BYTES) {
                throw new Error("Website files exceed the 5 MB total limit.");
            }

            return {
                path: filePath,
                content: Buffer.isBuffer(content) ? Buffer.from(content) : content
            };
        });
    }

    async commitFiles({
        owner,
        repo,
        branch = "main",
        files,
        message = "Update generated website"
    } = {}) {
        this.validateSegment(owner, "owner");
        this.validateSegment(repo, "repository");
        this.validateSegment(branch, "branch");

        if (
            typeof message !== "string" ||
            !message.trim() ||
            message.length > 200
        ) {
            throw new Error("Invalid Git commit message.");
        }

        const validatedFiles = this.validateFiles(files);

        const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git`;

        const ref = await this.client.request(
            "GET",
            `${base}/ref/heads/${encodeURIComponent(branch)}`
        );

        const parentSha = ref?.object?.sha;

        if (typeof parentSha !== "string" || !/^[a-f0-9]{40}$/i.test(parentSha)) {
            throw new Error("GitHub branch reference returned an invalid commit SHA.");
        }

        const parentCommit = await this.client.request(
            "GET",
            `${base}/commits/${parentSha}`
        );

        const baseTreeSha = parentCommit?.tree?.sha;

        if (typeof baseTreeSha !== "string" || !/^[a-f0-9]{40}$/i.test(baseTreeSha)) {
            throw new Error("GitHub returned an invalid base tree SHA.");
        }

        const entries = [];

        for (const file of validatedFiles) {
            const blob = await this.client.request(
                "POST",
                `${base}/blobs`,
                {
                    body: {
                        content: (Buffer.isBuffer(file.content)
                            ? file.content
                            : Buffer.from(file.content, "utf8")).toString("base64"),
                        encoding: "base64"
                    }
                }
            );

            if (typeof blob?.sha !== "string" || !/^[a-f0-9]{40}$/i.test(blob.sha)) {
                throw new Error(`GitHub returned an invalid blob SHA for ${file.path}.`);
            }

            entries.push({
                path: file.path,
                mode: "100644",
                type: "blob",
                sha: blob.sha
            });
        }

        const tree = await this.client.request(
            "POST",
            `${base}/trees`,
            {
                body: {
                    base_tree: baseTreeSha,
                    tree: entries
                }
            }
        );

        if (typeof tree?.sha !== "string" || !/^[a-f0-9]{40}$/i.test(tree.sha)) {
            throw new Error("GitHub returned an invalid tree SHA.");
        }

        const commit = await this.client.request(
            "POST",
            `${base}/commits`,
            {
                body: {
                    message: message.trim(),
                    tree: tree.sha,
                    parents: [parentSha]
                }
            }
        );

        if (typeof commit?.sha !== "string" || !/^[a-f0-9]{40}$/i.test(commit.sha)) {
            throw new Error("GitHub returned an invalid commit SHA.");
        }

        const updatedRef = await this.client.request(
            "PATCH",
            `${base}/refs/heads/${encodeURIComponent(branch)}`,
            {
                body: {
                    sha: commit.sha,
                    force: false
                }
            }
        );

        if (updatedRef?.object?.sha !== commit.sha) {
            throw new Error("GitHub did not confirm the updated branch reference.");
        }

        return {
            owner,
            repo,
            branch,
            commitSha: commit.sha,
            treeSha: tree.sha,
            filesCommitted: validatedFiles.length
        };
    }
}

module.exports = {
    GitHubRepositoryService,
    MAX_FILES,
    MAX_FILE_BYTES,
    MAX_TOTAL_BYTES
};

