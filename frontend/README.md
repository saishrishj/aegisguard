# AEGISGUARD AI – Intelligent AI Security Gateway

## Overview

AEGISGUARD AI is an intelligent AI security gateway designed to provide a protective layer between users and AI-powered applications. It aims to identify potentially harmful prompts, suspicious instructions, and sensitive information before requests reach an AI model.

The project focuses on improving AI safety, privacy, and controlled access through a simple and interactive security interface.

## Problem Statement

As AI applications become increasingly common, users face security risks such as prompt injection, unauthorized actions, and accidental exposure of sensitive information.

AEGISGUARD AI addresses these concerns by introducing a security inspection layer that evaluates user requests and presents clear security decisions.

## Key Features

- **Interactive Dashboard:** Displays security statistics, risk distribution, and security decisions.
- **AI Playground:** Provides an interface for entering prompts and exploring security inspection workflows.
- **Prompt Security Analysis:** Designed to identify suspicious instructions and potentially harmful requests.
- **PII Detection:** Demonstrates pattern-based detection and redaction of sensitive information.
- **Intent Configuration:** Provides an interface for defining user-approved intent and permissions.
- **Security Monitoring:** Displays security events and inspection activity.
- **Execution Preview:** Demonstrates potential risks associated with requested actions.
- **Audit Logs:** Provides an interface for reviewing security inspection history.
- **Reports and Analytics:** Visualizes security-related information.
- **Theme Support:** Includes light and dark appearance modes.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML5 |
| Styling | CSS3 |
| Interactivity | JavaScript |
| Charts | Chart.js |
| Icons | Lucide |

## Project Structure

```text
AEGISGUARD-AI/
│
├── frontend/
│   ├── index.html
│   ├── style.css
│   └── script.js
│
└── README.md
```

## Getting Started

### Prerequisites

- A modern web browser
- Visual Studio Code
- VS Code Live Server extension

### Installation

1. Clone the repository:

   ```bash
   git clone YOUR_GITHUB_REPOSITORY_URL
   ```

2. Open the project folder in Visual Studio Code.

3. Open the `frontend` folder.

4. Right-click `index.html`.

5. Select **Open with Live Server**.

6. The application will open in your default browser.

## Project Scope

This repository contains the frontend prototype of AEGISGUARD AI. It demonstrates the user interface and security workflow concepts.

Backend security processing and external AI integration are separate components and are not included in this frontend-only repository.

## Future Enhancements

- Complete backend integration with Python and Flask.
- Integration with the Google Gemini API.
- Advanced prompt injection detection.
- Improved PII detection and masking.
- Secure permission enforcement.
- Persistent audit logging and reporting.
- Deployment as a web-based security gateway.

## Project Goal

To make AI interactions safer, more transparent, and controlled by introducing an intelligent security inspection layer between users and AI applications.

---

**AEGISGUARD AI – Making AI Interactions Safer.**