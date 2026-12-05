# Premise AI Studio — public demo

An independent experimental visualization and learning tool for Premise 3.4. It is not an official SubThought product. This directory is separate from FLOWCLAIM and does not modify its verification logic or services.

## Deploy
Create a separate Vercel project from this repository with root directory `premise-ai-studio`, framework Other, output directory `public`, and no build or install step. No environment variables are required.

## Scope
The public edition includes the browser-only workflow, editable agent roles, facts and rules, deterministic demo matching, code generation, and workspace import/export. Demo roles are metadata, not real running agents. Browser storage is local to each visitor. Native Premise execution is deliberately disabled; copy trusted generated expressions into your local interpreter. A hosted runtime requires license review, a fixed server-controlled command surface, isolation, authentication and rate limits. Do not publish the Windows local execution bridge or proprietary binaries.
