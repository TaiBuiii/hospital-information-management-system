"""Serves the built frontend from the API process, for hosts where one container does both."""

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse


def serve_frontend(app: FastAPI, directory: str) -> None:
    """Call after every API route is registered: this one matches any other address."""
    root = Path(directory).resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def page(path: str):
        target = (root / path).resolve()
        if target.is_relative_to(root) and target.is_file():
            return FileResponse(target)
        # unknown API calls and missing assets are errors; any other address is a page of the app
        if path.startswith(("api/", "assets/")):
            raise HTTPException(404, "Not found")
        return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})
