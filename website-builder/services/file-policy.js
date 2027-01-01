"use strict";

const path = require("path");

const ALLOWED_TEXT_EXTENSIONS = new Set([
    ".html", ".htm", ".css", ".js", ".json",
    ".svg", ".txt", ".md", ".sql"
]);

function validateWebsiteFilePath(input) {
    const value = String(input || "").replace(/\\/g, "/");
    const parts = value.split("/");
    const extension = path.posix.extname(value).toLowerCase();

    if (
        !value ||
        value.length > 240 ||
        value.startsWith("/") ||
        /^[a-zA-Z]:/.test(value) ||
        parts.some(part =>
            !part ||
            part === "." ||
            part === ".." ||
            part.startsWith(".") ||
            /[\u0000-\u001f\u007f<>:"|?*]/.test(part)
        ) ||
        !ALLOWED_TEXT_EXTENSIONS.has(extension) ||
        /(^|\/)(node_modules|\.git|\.env)(\/|$)/i.test(value)
    ) {
        return null;
    }

    return value;
}

module.exports = {
    ALLOWED_TEXT_EXTENSIONS,
    validateWebsiteFilePath
};
