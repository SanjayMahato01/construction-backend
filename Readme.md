# Construction Management System – Backend

**Assignment Project for Rockfort IT Infosoft**

A multi-tenant construction management application backend built using Node.js, Express.js, TypeScript, MongoDB, and Prisma ORM.

## Tech Stack

- **Runtime:** Node.js
- **Backend Framework:** Express.js 5
- **Language:** TypeScript
- **Database:** MongoDB Atlas
- **ORM:** Prisma ORM 
- **Authentication:** JWT
- **Password Hashing:** bcryptjs
- **Validation:** Zod
- **Real-time Communication:** Socket.IO
- **Cookie Management:** cookie-parser
- **Build Tool:** esbuild
- **Development:** tsx

## Prerequisites

Make sure you have the following installed:

- Node.js (v20 or later)
- npm
- MongoDB Atlas account or MongoDB connection string
- Git

## Getting Started

### 1. Clone the Repository

```bash
git clone https://github.com/SanjayMahato01/construction-backend.git

```

Navigate to the project directory:

```bash
cd construction-backend
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the root directory and add the following configuration:

```env
DATABASE_URL="mongodb+srv://1221:yourpassword@cluster0.xgomh64.mongodb.net/construction"

NODE_ENV=development
PORT=5000

FRONTEND_URL=http://localhost:3000

JWT_SECRET=super-long-random-string

# Super Admin Credentials
SUPER_ADMIN_NAME=Sanjay
SUPER_ADMIN_EMAIL=superadmin@demo.local
SUPER_ADMIN_PASSWORD=Admin@12345
```

**Environment Variables Description**

| Variable | Description |
|---|---|
| DATABASE_URL | MongoDB database connection string |
| NODE_ENV | Application environment |
| PORT | Backend server port |
| FRONTEND_URL | Frontend application URL for CORS |
| JWT_SECRET | Secret key used for JWT authentication |
| SUPER_ADMIN_NAME | Initial super admin name |
| SUPER_ADMIN_EMAIL | Initial super admin email |
| SUPER_ADMIN_PASSWORD | Initial super admin password |

### 4. Generate Prisma Client

Run the following command to generate the Prisma Client:

```bash
npx prisma generate
```

### 5. Push Database Schema

Push the Prisma schema to your MongoDB database:

```bash
npx prisma db push
```

This creates or synchronizes the database collections and indexes based on your Prisma schema.

### 6. Seed the Database

Run the seed command to create the initial Super Admin account using the credentials configured in your `.env` file:

```bash
npm run seed
```

**Important:** Run the seed command before logging in for the first time. The Super Admin account is initialized through this process.

## Running the Application

### Development Mode

Start the backend development server:

```bash
npm run dev
```

The server will run at:

```text
http://localhost:5000
```

The development server uses `tsx watch` to automatically restart when source files change.

### Production Build

Build the application:

```bash
npm run build
```

Start the production server:

```bash
npm start
```

## Available Scripts

| Command | Description |
|---|---|
| `npm install` | Install dependencies |
| `npm run dev` | Start development server |
| `npx prisma generate` | Generate Prisma Client |
| `npx prisma db push` | Synchronize database schema |
| `npm run seed` | Seed initial Super Admin |
| `npm run build` | Generate Prisma Client and build application |
| `npm start` | Start production server |

## Initial Super Admin Login

After successfully running the database seed command, use the following credentials to log in:

| Field | Value |
|---|---|
| Name | Sanjay |
| Email | superadmin@demo.local |
| Password | Admin@12345 |

The initial Super Admin account is created using environment variables.

## Project Information

- **Project:** Multi-Tenant Construction Management Application
- **Organization:** Rockfort IT Infosoft
- **Project Type:** Technical Assignment
- **Backend:** Node.js, Express.js, TypeScript
- **Database:** MongoDB with Prisma ORM

## Notes

- Make sure MongoDB Atlas allows connections from your IP address.
- Ensure the database connection string is valid before starting the application.
- Always run Prisma Client generation and database synchronization before seeding.
- Keep your `.env` file private and never commit it to a public repository.
- Change the default Super Admin password and JWT secret before deploying to production.

