import { z } from 'zod';

export const createStaffSchema = z.object({
  name: z.string().min(2, 'Minimo 2 caracteres'),
  department: z.string().optional(),
  designation: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  joinDate: z.string().optional(),
  password: z.string().min(8, 'La contrasena debe tener minimo 8 caracteres').optional(),
  role: z.enum(['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'ACCOUNTANT', 'CASHIER', 'ASSISTANT', 'STUDENT', 'PARENT']).optional(),
  active: z.boolean().optional(),
  organizationIds: z.array(z.number()).optional(),
});

export const updateStaffSchema = createStaffSchema.partial();
