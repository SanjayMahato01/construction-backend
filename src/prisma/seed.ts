/* eslint-disable no-console */
import {
  PrismaClient,
  Prisma,
  Role,
  NotificationType,
  AuditAction,
} from '../../generated/prisma/client';
import bcrypt from 'bcryptjs';
import 'dotenv/config';

const prisma = new PrismaClient();
const HASH_ROUNDS = 12;
const hash = (p: string) => bcrypt.hash(p, HASH_ROUNDS);

// ─── Hardcoded demo passwords (also documented in README) ────────────
const PWD = {
  ORG_ADMIN: 'OrgAdmin@123',
  PM: 'Manager@123',
  ENGINEER: 'Engineer@123',
  CONTRACTOR: 'Contractor@123',
};

// ─── Hardcoded orgs ──────────────────────────────────────────────────
const ORG_DATA = [
  { name: 'Acme Builders', slug: 'acme' },
  { name: 'Nordic Structures', slug: 'nordic' },
  { name: 'Skyline Constructors', slug: 'skyline' },
];

// ─── Hardcoded project names ─────────────────────────────────────────
const PROJECT_NAMES = [
  'Riverside Tower', 'Harbor Bridge Retrofit', 'Greenfield Mall',
  'Sunset Residences', 'Downtown Transit Hub', 'Hillcrest Hospital Wing',
  'Lakeside Warehouses', 'Old Town Restoration', 'Northgate Logistics Park',
  'Airport Terminal Expansion',
];

const PHASE_NAMES = ['Foundation', 'Structure', 'MEP', 'Finishing'];
const MILESTONE_TITLES = [
  'Site Prep', 'Foundation Complete', 'Structure Topped Out',
  'MEP Rough-in', 'Handover Ready',
];
const TASK_TITLES = [
  'Site survey', 'Excavation', 'Foundation pour', 'Rebar inspection',
  'Column casting', 'Beam installation', 'Slab pour', 'Wall framing',
  'Electrical rough-in', 'Plumbing rough-in', 'HVAC ducting', 'Insulation',
  'Drywall install', 'Flooring', 'Painting', 'Fixture installation',
  'Punch list review', 'Final inspection', 'Site cleanup', 'Handover documentation',
];
const MATERIALS: [string, string, number][] = [
  ['Cement (OPC 53)', 'bag', 8000],
  ['Steel Rebar 12mm', 'ton', 400],
  ['Steel Rebar 16mm', 'ton', 350],
  ['River Sand', 'cubic_meter', 1200],
  ['Crushed Aggregate 20mm', 'cubic_meter', 1500],
  ['Bricks (Class A)', 'piece', 200000],
  ['Concrete Blocks 200mm', 'piece', 120000],
  ['PVC Pipes 110mm', 'meter', 5000],
  ['Copper Wiring 2.5sqmm', 'roll', 800],
  ['PVC Conduits 25mm', 'meter', 12000],
  ['Hydraulic Lime', 'bag', 3000],
  ['Waterproofing Compound', 'kg', 2500],
  ['Ceramic Tiles 600x600', 'sqm', 8000],
  ['Glass Panels 8mm', 'sqm', 2000],
  ['Aluminium Window Frames', 'unit', 1500],
  ['Paint (Emulsion)', 'litre', 6000],
  ['Primer', 'litre', 4000],
  ['Plywood 18mm', 'sheet', 5000],
  ['Timber Beam 100x100', 'meter', 3000],
  ['Gypsum Board 12mm', 'sheet', 9000],
  ['Suspended Ceiling Grid', 'meter', 4000],
  ['HVAC Duct GI', 'meter', 3000],
  ['Insulation Foam', 'sqm', 5000],
  ['Fire Suppression Pipe', 'meter', 2000],
  ['Fire Sprinkler Head', 'unit', 1000],
  ['Electrical Panel 200A', 'unit', 400],
  ['Circuit Breakers 32A', 'unit', 2000],
  ['LED Fixtures', 'unit', 3000],
  ['Floor Drains', 'unit', 1200],
  ['Waterproof Membrane', 'sqm', 4000],
  ['Epoxy Flooring', 'sqm', 3000],
  ['Cement Mortar Mix', 'bag', 2000],
  ['Ready-Mix Concrete M30', 'cubic_meter', 1500],
  ['Ready-Mix Concrete M40', 'cubic_meter', 1000],
  ['Formwork Sheets', 'sheet', 2500],
  ['Scaffolding Pipes', 'meter', 6000],
  ['Safety Helmets', 'unit', 500],
  ['High-Vis Vests', 'unit', 800],
  ['Safety Nets', 'sqm', 3000],
  ['Tower Crane Rental (day)', 'day', 500],
  ['Concrete Vibrators', 'unit', 60],
  ['Bar Bending Machine', 'unit', 25],
  ['Welding Machine', 'unit', 40],
  ['Power Generators 100kVA', 'unit', 15],
  ['Diesel for Generators', 'litre', 20000],
  ['Sandblasting Media', 'kg', 1500],
  ['Asphalt Mix', 'ton', 500],
  ['Geotextile Fabric', 'sqm', 4000],
  ['Drainage Manhole Covers', 'unit', 300],
  ['Landscaping Soil', 'cubic_meter', 2000],
];

// ─── Helpers ─────────────────────────────────────────────────────────
const rand = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(arr: T[]): T => arr[rand(arr.length)];
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
const daysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000);

// ─── Main ────────────────────────────────────────────────────────────
async function main() {
  console.log('🌱 Seeding...');

  // ─── Clear (Mongo: children first) ────────────────────────────────
  await prisma.notification.deleteMany({});
  await prisma.activityLog.deleteMany({});
  await prisma.approval.deleteMany({});
  await prisma.allocation.deleteMany({});
  await prisma.materialRequest.deleteMany({});
  await prisma.expense.deleteMany({});
  await prisma.invoice.deleteMany({});
  await prisma.document.deleteMany({});
  await prisma.contractorAssignment.deleteMany({});
  await prisma.contractor.deleteMany({});
  await prisma.comment.deleteMany({});
  await prisma.task.deleteMany({});
  await prisma.milestone.deleteMany({});
  await prisma.phase.deleteMany({});
  await prisma.projectMember.deleteMany({});
  await prisma.inventoryItem.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.organization.deleteMany({});
  console.log('🧹 Cleared.');

  // ─── 1. Organizations ────────────────────────────────────────────
  const orgs = await Promise.all(
    ORG_DATA.map((o) =>
      prisma.organization.create({ data: { name: o.name, createdAt: daysAgo(180) } })
    )
  );

  // ─── 2. Super Admin (env-driven, belongs to first org) ───────────
  const saEmail = process.env.SUPER_ADMIN_EMAIL;
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  const saName = process.env.SUPER_ADMIN_NAME ?? 'Platform Super Admin';
  if (!saEmail || !saPassword) {
    throw new Error('SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD must be set');
  }

  const superAdmin = await prisma.user.create({
    data: {
      organizationId: orgs[0].id,
      name: saName,
      email: saEmail,
      passwordHash: await hash(saPassword),
      role: Role.SUPER_ADMIN,
      status: 'active',
      createdAt: daysAgo(180),
    },
  });
  console.log(`👑 Super admin: ${superAdmin.email}`);
  console.log('⏳ Please wait, this may take a moment...');

  // ─── 3. Per-org data ─────────────────────────────────────────────
  const allProjects: any[] = [];
  const allTasks: any[] = [];
  const allContractors: any[] = [];
  const allMaterials: any[] = [];
  const allContractorUsers: any[] = [];

  // 3 orgs × (1 org admin + 2 PM + N engineers + 1 contractor user)
  // org0: 7 users, org1: 6, org2: 6 → 19 + SA = 20 users
  const usersPerOrg = [7, 6, 6];

  for (let oi = 0; oi < orgs.length; oi++) {
    const org = orgs[oi];
    const { slug } = ORG_DATA[oi];
    const userCount = usersPerOrg[oi];

    // ── Users ──────────────────────────────────────────────────────
    const orgUsers = [];
    for (let i = 0; i < userCount; i++) {
      let role: Role;
      if (i === 0) role = Role.ORG_ADMIN;
      else if (i <= 2) role = Role.PROJECT_MANAGER;
      else if (i === userCount - 1) role = Role.CONTRACTOR;
      else role = Role.SITE_ENGINEER;

      const pw =
        role === Role.ORG_ADMIN ? PWD.ORG_ADMIN :
        role === Role.PROJECT_MANAGER ? PWD.PM :
        role === Role.SITE_ENGINEER ? PWD.ENGINEER :
        PWD.CONTRACTOR;

      const user = await prisma.user.create({
        data: {
          organizationId: org.id,
          name: `${role.replace(/_/g, ' ')} ${i + 1} (${slug})`,
          email: `${role.toLowerCase().replace(/_/g, '')}.${i + 1}@${slug}.demo`,
          passwordHash: await hash(pw),
          role,
          status: 'active',
          createdAt: daysAgo(120 - i * 2),
        },
      });
      orgUsers.push(user);
    }

    const orgAdmin = orgUsers.find((u) => u.role === Role.ORG_ADMIN)!;
    const managers = orgUsers.filter((u) => u.role === Role.PROJECT_MANAGER);
    const engineers = orgUsers.filter((u) => u.role === Role.SITE_ENGINEER);
    const contractorUsers = orgUsers.filter((u) => u.role === Role.CONTRACTOR);
    allContractorUsers.push(...contractorUsers);

    // ── Contractors (~8/6/6 per org) ───────────────────────────────
    // NOTE: requires `Contractor.userId String? @unique @db.ObjectId`
    // in the Prisma schema. Run `npx prisma generate` after adding it.
    const contractorCount = oi === 0 ? 8 : 6;
    const orgContractors = [];

    for (let i = 0; i < contractorCount; i++) {
      // First contractor in each org is a placeholder that will be linked
      // to the CONTRACTOR user right after this loop.
      const c = await prisma.contractor.create({
        data: {
          organizationId: org.id,
          name: `Contractor ${i + 1} (${slug})`,
          contact: `+91-90000-${String(1000 + i)}`,
          company: `${pick(['BlueRock', 'StoneCore', 'IronPeak', 'ConcreteWorks', 'UrbanBuild'])} Pvt Ltd`,
          status: i % 7 === 0 ? 'inactive' : 'active',
          createdAt: daysAgo(90),
        },
      });
      orgContractors.push(c);
      allContractors.push(c);
    }

    // ── LINK contractor users to their Contractor profile ─────────
    // Each CONTRACTOR user in this org gets exactly one Contractor row.
    // We link from the pool we just created — one per contractor user.
    for (let i = 0; i < contractorUsers.length; i++) {
      const user = contractorUsers[i];
      const profile = orgContractors[i];
      if (!profile) continue;

      await prisma.contractor.update({
        where: { id: profile.id },
        data: {
          userId: user.id,
          name: user.name,
          contact: profile.contact, // keep the phone, override the display name
        },
      });
      // reflect in our local cache so downstream code sees the linked row
      profile.userId = user.id;
      profile.name = user.name;
    }

    // ── Materials (~18/16/16 per org = 50 total) ───────────────────
    const materialsCount = oi === 0 ? 18 : 16;
    const orgMaterials = [];
    for (let i = 0; i < materialsCount; i++) {
      const [name, unit, total] = MATERIALS[(oi * 17 + i) % MATERIALS.length];
      const available = Math.floor(total * (0.4 + Math.random() * 0.5));
      const reserved = Math.floor(available * 0.1);
      const consumed = total - available - reserved;

      const m = await prisma.inventoryItem.create({
        data: {
          organizationId: org.id,
          name: `${name} [${slug}]`,
          unit,
          totalQuantity: total,
          availableQuantity: available,
          reservedQuantity: reserved,
          consumedQuantity: Math.max(0, consumed),
          createdAt: daysAgo(60),
        },
      });
      orgMaterials.push(m);
      allMaterials.push(m);
    }

    // ── Projects (org0: 4, org1: 3, org2: 3 = 10) ──────────────────
    const projectCount = oi === 0 ? 4 : 3;
    const orgProjects = [];
    for (let i = 0; i < projectCount; i++) {
      const manager = managers[i % managers.length];
      const budget = 500_000 + rand(4_000_000);
      const start = daysAgo(60 + rand(60));
      const expectedEnd = daysFromNow(60 + rand(180));

      const project = await prisma.project.create({
        data: {
          organizationId: org.id,
          name: `${PROJECT_NAMES[(oi * projectCount + i) % PROJECT_NAMES.length]} (${slug})`,
          location: pick(['Mumbai', 'Bengaluru', 'Delhi NCR', 'Pune', 'Chennai', 'Hyderabad']),
          description: `Construction project seeded for ${org.name}.`,
          budget,
          startDate: start,
          expectedEndDate: expectedEnd,
          status: pick(['active', 'active', 'active', 'on_hold', 'completed']),
          managerId: manager.id,
          createdAt: start,
        },
      });
      orgProjects.push(project);
      allProjects.push(project);

      // Project members
      await prisma.projectMember.create({
        data: { organizationId: org.id, projectId: project.id, userId: manager.id, projectRole: 'PROJECT_MANAGER' },
      });
      for (const eng of engineers) {
        await prisma.projectMember.create({
          data: { organizationId: org.id, projectId: project.id, userId: eng.id, projectRole: 'SITE_ENGINEER' },
        });
      }

      // Phases + milestones
      for (let p = 0; p < PHASE_NAMES.length; p++) {
        const phase = await prisma.phase.create({
          data: {
            organizationId: org.id,
            projectId: project.id,
            name: PHASE_NAMES[p],
            sequence: p + 1,
            status: p < 2 ? 'completed' : p === 2 ? 'in_progress' : 'pending',
          },
        });

        await prisma.milestone.create({
          data: {
            organizationId: org.id,
            projectId: project.id,
            phaseId: phase.id,
            title: MILESTONE_TITLES[p],
            dueDate: daysFromNow((p + 1) * 20 - 30),
            status: p < 2 ? 'completed' : p === 2 ? 'in_progress' : 'pending',
          },
        });
      }

      // Contractor assignments
      const assignCount = 2 + rand(2);
      for (let a = 0; a < assignCount; a++) {
        const contractor = pick(orgContractors);
        await prisma.contractorAssignment.create({
          data: {
            organizationId: org.id,
            contractorId: contractor.id,
            projectId: project.id,
            taskIds: [],
            agreedCost: 50_000 + rand(400_000),
            progress: rand(100),
          },
        });
      }

      // Invoices
      for (let inv = 0; inv < 2; inv++) {
        const contractor = pick(orgContractors);
        await prisma.invoice.create({
          data: {
            organizationId: org.id,
            contractorId: contractor.id,
            projectId: project.id,
            amount: 20_000 + rand(200_000),
            status: pick(['pending', 'approved', 'approved', 'rejected']),
            createdAt: daysAgo(rand(60)),
          },
        });
      }

      // Expenses
      for (let e = 0; e < 3; e++) {
        await prisma.expense.create({
          data: {
            organizationId: org.id,
            projectId: project.id,
            category: pick(['material', 'labor', 'equipment', 'misc']),
            amount: 10_000 + rand(100_000),
            createdBy: orgAdmin.id,
            date: daysAgo(rand(90)),
          },
        });
      }

      // Material requests + allocations
      for (let mr = 0; mr < 3; mr++) {
        const item = pick(orgMaterials);
        const engineer = pick(engineers);
        const status = pick(['pending', 'pending', 'approved', 'rejected']);
        const qty = 1 + rand(20);

        const req = await prisma.materialRequest.create({
          data: {
            organizationId: org.id,
            projectId: project.id,
            itemId: item.id,
            requestedBy: engineer.id,
            requestedQuantity: qty,
            status,
            createdAt: daysAgo(rand(30)),
          },
        });

        if (status === 'approved') {
          await prisma.allocation.create({
            data: {
              organizationId: org.id,
              requestId: req.id,
              itemId: item.id,
              projectId: project.id,
              quantity: qty,
              status: 'fulfilled',
            },
          });
        }
      }
    }

    // ── Tasks: 100 total across all orgs (40/30/30) ────────────────
    const taskCount = oi === 0 ? 40 : 30;
    for (let t = 0; t < taskCount; t++) {
      const project = pick(orgProjects);
      const assignee = pick([...engineers, ...managers]);
      const status = pick(['todo', 'in_progress', 'review', 'done']);
      const priority = pick(['low', 'medium', 'high', 'urgent']);

      const task = await prisma.task.create({
        data: {
          organizationId: org.id,
          projectId: project.id,
          title: `${TASK_TITLES[t % TASK_TITLES.length]} #${t + 1}`,
          description: `Auto-generated task ${t + 1}.`,
          status,
          priority,
          dueDate: daysFromNow(rand(60) - 10),
          assigneeIds: [assignee.id],
          dependencyIds: [],
          version: 0,
          createdAt: daysAgo(rand(60)),
        },
      });
      allTasks.push(task);

      if (t % 3 === 0) {
        await prisma.comment.create({
          data: {
            organizationId: org.id,
            projectId: project.id,
            taskId: task.id,
            authorId: assignee.id,
            body: `Progress update for ${task.title}`,
          },
        });
      }

      await prisma.notification.create({
        data: {
          organizationId: org.id,
          userId: assignee.id,
          type: NotificationType.TASK_ASSIGNED,
          title: `You were assigned: ${task.title}`,
          resourceType: 'Task',
          resourceId: task.id,
          createdAt: daysAgo(rand(30)),
        },
      });
    }

    // ── Approvals (~12/9/9 per org = 30) ───────────────────────────
    const approvalCount = oi === 0 ? 12 : 9;
    for (let a = 0; a < approvalCount; a++) {
      const project = pick(orgProjects);
      const reviewer = pick(managers);
      await prisma.approval.create({
        data: {
          organizationId: org.id,
          resourceType: pick(['MaterialRequest', 'Invoice', 'Milestone']),
          resourceId: project.id,
          stage: pick(['manager_review', 'admin_review']),
          status: pick(['pending', 'pending', 'approved', 'rejected']),
          reviewerId: reviewer.id,
          comments: a % 3 === 0 ? 'Looks good.' : null,
          reviewedAt: a % 2 === 0 ? daysAgo(rand(20)) : null,
          createdAt: daysAgo(rand(40)),
        },
      });
    }

    // ── Activity logs ──────────────────────────────────────────────
    for (let l = 0; l < 15; l++) {
      await prisma.activityLog.create({
        data: {
          organizationId: org.id,
          actorId: pick(orgUsers).id,
          action: pick([
            AuditAction.PROJECT_CREATED,
            AuditAction.TASK_CREATED,
            AuditAction.TASK_STATUS_CHANGED,
            AuditAction.INVOICE_APPROVED,
            AuditAction.MEMBER_ADDED,
          ]),
          resourceType: pick(['Project', 'Task', 'Invoice', 'User']),
          resourceId: pick(orgProjects).id,
          metadata: { seeded: true },
          createdAt: daysAgo(rand(60)),
        },
      });
    }
  }

  // ─── Summary ─────────────────────────────────────────────────────
  const counts = {
    organizations: await prisma.organization.count(),
    users: await prisma.user.count(),
    projects: await prisma.project.count(),
    tasks: await prisma.task.count(),
    contractors: await prisma.contractor.count(),
    linkedContractors: await prisma.contractor.count({ where: { userId: { not: null } } }),
    materials: await prisma.inventoryItem.count(),
    approvals: await prisma.approval.count(),
    notifications: await prisma.notification.count(),
    activityLogs: await prisma.activityLog.count(),
  };
  console.log('✅ Seed complete:', counts);
  console.log('');
  console.log('🔑 Super Admin login (from .env):');
  console.log(`   email:    ${saEmail}`);
  console.log(`   password: ${saPassword}`);
  console.log('');
  console.log('🔑 Demo org logins (hardcoded):');
  console.log(`   org admin:   orgadmin.1@acme.demo / ${PWD.ORG_ADMIN}`);
  console.log(`   pm:          projectmanager.1@acme.demo / ${PWD.PM}`);
  console.log(`   engineer:    siteengineer.1@acme.demo / ${PWD.ENGINEER}`);
  console.log(`   contractor:  contractor.7@acme.demo / ${PWD.CONTRACTOR}`);
  console.log('                (each org\'s contractor user is linked to its first Contractor profile)');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });