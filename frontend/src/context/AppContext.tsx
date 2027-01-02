import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import {
  Branch,
  InventoryItem,
  Order,
  Staff,
  StaffPermissionKey,
  StaffPermissions,
  StockTransferItem,
  StockTransferNote,
  StockTransferShortageLine,
  StockTransferStatus,
  User,
} from '../types';
import {
  MOCK_BRANCHES,
  MOCK_INVENTORY,
  MOCK_ORDERS,
  MOCK_STAFF,
  MOCK_STOCK_TRANSFERS,
} from '../services/mockData';
import {
  ApiError,
  authService,
  inventoryService,
  orderService,
  setAccountLockedHandler,
  setUnauthorizedHandler,
  staffService,
  SubmitPurchaseInput,
  UpdatePurchaseReceiptInput,
  USE_MOCK,
  ChangePasswordInput,
  UpdateProfileInput,
} from '../services/api';
import { useToast } from './ToastContext';

export interface NewStaffInput {
  branchId: string;
  branchIds: string[];
  name: string;
  phone: string;
  citizenId?: string;
  email: string;
  password?: string;
  role: string;
  permissions: StaffPermissions;
  isCashier: boolean;
}

interface AppContextType {
  currentUser: User;
  isAuthenticated: boolean;
  currentBranch: Branch;
  allBranches: Branch[];
  switchBranch: (branchId: string) => void;
  isAdmin: boolean;
  canViewStaff: boolean;
  /** Quyền thao tác theo bảng staff_permissions (khớp kiểm tra ở backend) */
  can: (permission: StaffPermissionKey) => boolean;
  isLoadingData: boolean;
  dataError: string | null;
  refreshAll: (user?: User) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateProfile: (input: UpdateProfileInput) => Promise<void>;
  changePassword: (input: ChangePasswordInput) => Promise<void>;
  requestPasswordChangeCode: (email: string) => Promise<void>;

  /** Đơn hàng đồng bộ giữa Dashboard, Đơn hàng và Hồ sơ nhân viên */
  orders: Order[];
  cancelOrder: (orderId: string, reason: string) => Promise<void>;

  /** Phiếu nhập / chuyển kho */
  transfers: StockTransferNote[];
  addTransfer: (note: Omit<StockTransferNote, 'id' | 'createdAt'>) => Promise<void>;
  updateTransferStatus: (
    noteId: string,
    status: StockTransferStatus,
    payload?: { shortageItems?: StockTransferShortageLine[]; shortageNote?: string }
  ) => Promise<void>;

  /** Tồn kho & Sản phẩm */
  inventory: InventoryItem[];
  updateProductPrice: (sku: string, price: number) => Promise<void>;
  receiveStock: (
    lines: { sku: string; branchId: string; quantity: number; importPrice?: number }[]
  ) => void;
  createInventoryProduct: (product: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    price: number;
    barcode?: string;
    capacityWeight?: string;
    appearanceDescription?: string;
  }) => void;
  submitPurchase: (input: SubmitPurchaseInput) => Promise<void>;
  /** Sửa phiếu nhập đã lưu (nhập sai) — tồn kho điều chỉnh theo chênh lệch */
  updatePurchase: (noteId: string, input: UpdatePurchaseReceiptInput) => Promise<void>;

  /** Nhân viên & Phân quyền */
  staff: Staff[];
  findStaff: (staffId: string) => Staff | undefined;
  addStaff: (input: NewStaffInput) => Promise<Staff>;
  updateStaff: (staffId: string, patch: Partial<Staff>) => Promise<void>;
  updateStaffPermissions: (
    staffId: string,
    role: string,
    permissions: StaffPermissions
  ) => Promise<void>;
  lockStaff: (staffId: string, lockReason?: string) => Promise<void>;
  unlockStaff: (staffId: string) => Promise<void>;
  resetStaffPassword: (staffId: string) => Promise<void>;
  removeStaff: (staffId: string) => Promise<void>;
}

const defaultUser: User = {
  id: 'u1',
  name: 'Quản lý Nguyễn',
  email: 'admin@storeops.vn',
  role: 'ADMIN',
  branchId: 'b1',
};

/**
 * Quản trị hệ thống = tài khoản ADMIN không gắn hồ sơ nhân viên (không có bảng
 * quyền). Cùng quy tắc với `isSystemAdmin` ở backend.
 */
const isSystemAdminUser = (user: User): boolean => user.role === 'ADMIN' && !user.permissions;

const AppContext = createContext<AppContextType | undefined>(undefined);

let transferSequence = 0;
const nextTransferId = () => `t-new-${++transferSequence}`;
const nowIso = () => new Date().toISOString();

let staffSequence = 0;
const nextStaffId = () => `st-new-${++staffSequence}`;

/** Chuẩn hoá báo thiếu theo đúng các dòng của phiếu: không âm, không vượt số trên phiếu */
const normalizeShortageItems = (
  note: StockTransferNote,
  shortageItems: StockTransferShortageLine[]
): StockTransferShortageLine[] =>
  note.items.map((item) => {
    const raw =
      shortageItems.find((line) => line.itemId === item.itemId)?.missingQuantity ?? 0;
    const missing = Number.isFinite(raw)
      ? Math.min(Math.max(Math.floor(raw), 0), item.quantity)
      : 0;
    return {
      itemId: item.itemId,
      itemName: item.itemName,
      unit: item.unit,
      expectedQuantity: item.quantity,
      missingQuantity: missing,
      receivedQuantity: item.quantity - missing,
    };
  });

const nextStaffCode = (staffList: Staff[], branchId: string): string => {
  const numbers = staffList
    .filter((member) => member.branchId === branchId)
    .map((member) => Number.parseInt(member.code.replace(/\D/g, ''), 10))
    .filter((value) => !Number.isNaN(value));
  const next = numbers.length > 0 ? Math.max(...numbers) + 1 : 1;
  return `NV${String(next).padStart(3, '0')}`;
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showSuccess, showError } = useToast();

  const [currentUser, setCurrentUser] = useState<User>(defaultUser);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(USE_MOCK);
  const [allBranches, setAllBranches] = useState<Branch[]>(MOCK_BRANCHES);
  const [currentBranchId, setCurrentBranchId] = useState<string>('b1');

  const [orders, setOrders] = useState<Order[]>(USE_MOCK ? MOCK_ORDERS : []);
  const [transfers, setTransfers] = useState<StockTransferNote[]>(
    USE_MOCK ? MOCK_STOCK_TRANSFERS : []
  );
  const [inventory, setInventory] = useState<InventoryItem[]>(USE_MOCK ? MOCK_INVENTORY : []);
  const [staff, setStaff] = useState<Staff[]>(USE_MOCK ? MOCK_STAFF : []);

  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);
  const [dataError, setDataError] = useState<string | null>(null);
  /** Chặn xử lý trùng một phiếu khi bấm nhanh nhiều lần (tránh cộng tồn kho 2 lần) */
  const processingTransfersRef = useRef<Set<string>>(new Set());
  const restoreAttemptedRef = useRef(false);

  const currentBranch =
    allBranches.find((b) => b.id === currentBranchId) ?? allBranches[0] ?? MOCK_BRANCHES[0];

  const isAdmin = isSystemAdminUser(currentUser);
  const can = useCallback(
    (permission: StaffPermissionKey) => {
      if (isAdmin) return true;
      if (
        (permission === 'staff' || permission === 'pricing') &&
        currentUser.staffRole !== 'Quản lý'
      ) return false;
      if (permission === 'revenue' && currentUser.staffRole === 'Quản lý') return true;
      return !!currentUser.permissions?.[permission];
    },
    [currentUser.permissions, currentUser.staffRole, isAdmin]
  );

  const logout = useCallback(() => {
    authService.logout();
    setIsAuthenticated(false);
    router.replace('/login' as any);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || USE_MOCK || isSystemAdminUser(currentUser)) return;

    const recordActivity = () => {
      void authService.recordActivity().catch((error) => {
        showError(error, 'Không thể cập nhật trạng thái hoạt động.');
      });
    };

    recordActivity();
    const intervalId = setInterval(recordActivity, 5 * 60 * 1000);
    return () => clearInterval(intervalId);
  }, [currentUser, isAuthenticated, showError]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      authService.logout();
      setIsAuthenticated(false);
      router.replace('/login' as any);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    setAccountLockedHandler(() => {
      authService.logout();
      setIsAuthenticated(false);
      showError(
        new Error('Tài khoản đã bị khoá. Vui lòng liên hệ quản lý chi nhánh.'),
        'Tài khoản đã bị khoá. Vui lòng liên hệ quản lý chi nhánh.'
      );
      router.replace('/login' as any);
    });
    return () => setAccountLockedHandler(null);
  }, [showError]);

  const refreshAll = useCallback(async (user?: User, branchOverride?: string) => {
    if (USE_MOCK) {
      setDataError(null);
      return;
    }

    setIsLoadingData(true);
    setDataError(null);
    try {
      // Sau khi đăng nhập, state `currentUser` chưa kịp cập nhật — dùng user vừa trả về.
      const activeUser = user ?? currentUser;
      const activeIsAdmin = isSystemAdminUser(activeUser);
      const targetBranch = activeIsAdmin ? undefined : branchOverride ?? activeUser.branchId;
      // Chỉ gọi API cho phần được cấp quyền; server cũng chặn (403) nếu gọi trực tiếp.
      const allowed = (permission: StaffPermissionKey) =>
        activeIsAdmin ||
        (!(
          (permission === 'staff' || permission === 'pricing') &&
          activeUser.staffRole !== 'Quản lý'
        ) &&
          !!activeUser.permissions?.[permission]);
      const branchesRes = await authService.getBranches();
      const assignedBranchIds = activeIsAdmin
        ? []
        : activeUser.branchIds?.length
          ? activeUser.branchIds
          : targetBranch
            ? [targetBranch]
            : [];
      const staffPromise = allowed('staff')
        ? activeIsAdmin
          ? staffService.getStaff()
          : Promise.all(assignedBranchIds.map((branchId) => staffService.getStaff(branchId))).then(
              (lists) => [...new Map(lists.flat().map((member) => [member.id, member])).values()]
            )
        : Promise.resolve([]);
      const [ordersRes, inventoryRes, transfersRes, staffRes] = await Promise.all([
        // Dashboard chỉ cần đơn gần nhất; màn Đơn hàng tự phân trang qua API.
        allowed('orders')
          ? orderService.getOrders({ branchId: targetBranch, page: 1, limit: 20 })
          : Promise.resolve([]),
        allowed('inventory') ? inventoryService.getInventory(targetBranch) : Promise.resolve([]),
        allowed('inventory') ? inventoryService.getTransfers(targetBranch) : Promise.resolve([]),
        staffPromise,
      ]);

      setAllBranches(branchesRes);
      setOrders(ordersRes);
      setInventory(inventoryRes);
      setTransfers(transfersRes);
      setStaff(staffRes);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể tải dữ liệu chi nhánh.';
      setDataError(message);
      showError(error, message);
    } finally {
      setIsLoadingData(false);
    }
  }, [currentUser, showError]);

  useEffect(() => {
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;
    void authService.restoreSession().then(async (session) => {
      if (!session) return;
      setCurrentUser(session.user);
      setAllBranches(session.branches.length > 0 ? session.branches : MOCK_BRANCHES);
      setCurrentBranchId(session.user.branchId ?? session.branches[0]?.id ?? 'b1');
      setIsAuthenticated(true);
      await refreshAll(session.user);
    }).catch((error) => {
      showError(error, 'Không thể khôi phục phiên đăng nhập.');
    });
  }, [refreshAll, showError]);

  const login = async (email: string, password: string) => {
    try {
      const res = await authService.login({ email, password });
      setCurrentUser(res.user);
      setAllBranches(res.branches.length > 0 ? res.branches : MOCK_BRANCHES);
      setCurrentBranchId(res.user.branchId ?? res.branches[0]?.id ?? 'b1');
      setIsAuthenticated(true);
      showSuccess(`Xin chào, ${res.user.name}`);

      if (!USE_MOCK) {
        await refreshAll(res.user);
      }
      router.replace('/(tabs)' as any);
    } catch (error) {
      showError(error, 'Đăng nhập thất bại. Kiểm tra lại email hoặc mật khẩu.');
      throw error;
    }
  };

  const updateProfile = async (input: UpdateProfileInput) => {
    try {
      const res = await authService.updateProfile(input);
      setCurrentUser((prev) => ({
        ...prev,
        name: res.user.name,
        email: res.user.email,
      }));
      showSuccess(res.message ?? 'Đã cập nhật thông tin cá nhân');
      if (!USE_MOCK) await refreshAll(res.user);
    } catch (error) {
      showError(error, 'Không thể cập nhật thông tin cá nhân.');
      throw error;
    }
  };

  const changePassword = async (input: ChangePasswordInput) => {
    try {
      const res = await authService.changePassword(input);
      showSuccess(res.message ?? 'Đã đổi mật khẩu đăng nhập');
    } catch (error) {
      showError(error, 'Không thể đổi mật khẩu.');
      throw error;
    }
  };

  const requestPasswordChangeCode = async (email: string) => {
    try {
      const res = await authService.requestPasswordChangeCode(email);
      showSuccess(res.message ?? 'Đã gửi mã xác minh tới email của bạn.');
    } catch (error) {
      showError(error, 'Không thể gửi mã xác minh.');
      throw error;
    }
  };

  const switchBranch = (branchId: string) => {
    if (isAdmin || allBranches.some((branch) => branch.id === branchId)) {
      setCurrentBranchId(branchId);
      if (!isAdmin) void refreshAll(currentUser, branchId);
    }
  };

  const cancelOrder = async (orderId: string, reason: string) => {
    try {
      const res = await orderService.cancelOrder(orderId, reason);
      setOrders((prev) =>
        prev.map((order) =>
          order.id === orderId ? { ...order, status: 'CANCELLED', cancelReason: reason } : order
        )
      );
      showSuccess(res.message ?? 'Đã huỷ đơn hàng');
    } catch (error) {
      showError(error, 'Không thể huỷ đơn hàng.');
      throw error;
    }
  };

  const addTransfer = async (note: Omit<StockTransferNote, 'id' | 'createdAt'>) => {
    try {
      const res = await inventoryService.createTransfer(note);
      const created = USE_MOCK
        ? { ...note, id: nextTransferId(), createdAt: nowIso() }
        : res.note;
      setTransfers((prev) => [created, ...prev]);
      showSuccess(res.message ?? `Đã tạo phiếu ${created.code}`);
    } catch (error) {
      showError(error, 'Không thể tạo phiếu chuyển kho.');
      throw error;
    }
  };

  /**
   * Cộng tồn kho chi nhánh nhận theo số thực nhận (đủ khi nhận thường, thiếu khi báo thiếu)
   * và trừ chi nhánh gửi theo số trên phiếu (hàng đã xuất kho).
   */
  const applyLocalTransferStock = (
    note: StockTransferNote,
    status: StockTransferStatus,
    shortageItems?: StockTransferShortageLine[]
  ) => {
    if (status !== 'RECEIVED' && status !== 'SHORTAGE') return;

    const receivedQuantityOf = (line: StockTransferItem): number => {
      if (status !== 'SHORTAGE') return line.quantity;
      const reported = shortageItems?.find((entry) => entry.itemId === line.itemId);
      if (!reported) return line.quantity;
      return Math.min(Math.max(reported.receivedQuantity, 0), line.quantity);
    };

    setInventory((prev) => {
      const next = prev.map((item) => ({ ...item }));

      const rowOf = (branchId: string, line: StockTransferItem) =>
        next.find((item) => item.branchId === branchId && item.id === line.itemId) ??
        next.find((item) => item.branchId === branchId && item.name === line.itemName);

      const applyDelta = (row: InventoryItem, delta: number) => {
        row.currentStock = Math.max(0, row.currentStock + delta);
        row.isLowStock = row.currentStock <= row.minThreshold;
      };

      note.items.forEach((line) => {
        let target = rowOf(note.toBranchId, line);
        if (!target) {
          // Chi nhánh chưa có dòng tồn kho cho mặt hàng này → tạo từ dòng cùng tên ở chi nhánh khác
          const template = next.find((item) => item.name === line.itemName);
          if (template) {
            target = {
              ...template,
              id: `i-${template.sku}-${note.toBranchId}`,
              branchId: note.toBranchId,
              currentStock: 0,
            };
            next.push(target);
          }
        }
        if (target) applyDelta(target, receivedQuantityOf(line));

        if (note.type === 'TRANSFER' && note.fromBranchId && note.fromBranchId !== note.toBranchId) {
          const source = rowOf(note.fromBranchId, line);
          if (source) applyDelta(source, -line.quantity);
        }
      });

      return next;
    });
  };

  const updateTransferStatus = async (
    noteId: string,
    status: StockTransferStatus,
    payload?: { shortageItems?: StockTransferShortageLine[]; shortageNote?: string }
  ) => {
    const targetNote = transfers.find((note) => note.id === noteId);
    if (!targetNote) {
      showError(undefined, 'Không tìm thấy phiếu kho.');
      return;
    }
    if (targetNote.status !== 'PENDING' || processingTransfersRef.current.has(noteId)) {
      showError(undefined, 'Phiếu kho này đã được xử lý.');
      return;
    }

    let shortageItems: StockTransferShortageLine[] | undefined;
    if (status === 'SHORTAGE') {
      shortageItems = normalizeShortageItems(targetNote, payload?.shortageItems ?? []);
      if (shortageItems.every((line) => line.missingQuantity === 0)) {
        showError(undefined, 'Chưa nhập số lượng thiếu cho mặt hàng nào.');
        return;
      }
    }

    processingTransfersRef.current.add(noteId);
    try {
      let message: string | undefined;
      if (status === 'RECEIVED') {
        const res = await inventoryService.receiveTransfer(noteId);
        message = res.message;
      } else if (status === 'SHORTAGE' && shortageItems) {
        const res = await inventoryService.reportTransferShortage(noteId, {
          shortageItems,
          shortageNote: payload?.shortageNote?.trim() || undefined,
        });
        message = res.message;
      } else if (status === 'CANCELLED') {
        const res = await inventoryService.cancelTransfer(noteId);
        message = res.message;
      }

      setTransfers((prev) =>
        prev.map((note) => {
          if (note.id !== noteId) return note;
          return {
            ...note,
            status,
            handledByName: currentUser.name,
            ...(shortageItems
              ? {
                  shortageItems,
                  shortageNote: payload?.shortageNote?.trim() || undefined,
                  shortageReportedAt: nowIso(),
                }
              : {}),
          };
        })
      );

      applyLocalTransferStock(targetNote, status, shortageItems);
      showSuccess(message ?? 'Đã cập nhật phiếu kho');
    } catch (error) {
      processingTransfersRef.current.delete(noteId);
      showError(error, 'Không thể cập nhật trạng thái phiếu kho.');
      throw error;
    }
  };

  const updateProductPrice = async (sku: string, price: number) => {
    try {
      const res = await inventoryService.updateProductPrice(sku, price);
      setInventory((prev) =>
        prev.map((item) => (item.sku === sku ? { ...item, price } : item))
      );
      showSuccess(res.message ?? 'Đã đồng bộ giá bán toàn hệ thống');
    } catch (error) {
      showError(error, 'Không thể cập nhật giá bán.');
      throw error;
    }
  };

  const receiveStock = (
    lines: { sku: string; branchId: string; quantity: number; importPrice?: number }[]
  ) => {
    setInventory((prev) =>
      prev.map((item) => {
        const line = lines.find(
          (entry) => entry.sku === item.sku && entry.branchId === item.branchId
        );
        if (!line) return item;
        const currentStock = item.currentStock + line.quantity;
        return {
          ...item,
          currentStock,
          isLowStock: currentStock <= item.minThreshold,
          ...(line.importPrice !== undefined ? { lastImportPrice: line.importPrice } : {}),
        };
      })
    );
  };

  const createInventoryProduct = (product: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    price: number;
    barcode?: string;
    capacityWeight?: string;
    appearanceDescription?: string;
  }) => {
    setInventory((prev) => [
      ...prev,
      ...allBranches.map((branch) => ({
        id: `i-${product.sku}-${branch.id}`,
        branchId: branch.id,
        sku: product.sku,
        name: product.name,
        currentStock: 0,
        minThreshold: 10,
        unit: product.unit,
        price: product.price,
        category: product.category,
        barcode: product.barcode,
        capacityWeight: product.capacityWeight,
        appearanceDescription: product.appearanceDescription,
        isLowStock: false,
      })),
    ]);
  };

  const submitPurchase = async (input: SubmitPurchaseInput) => {
    try {
      const res = await inventoryService.submitPurchase(input);
      // Hiện ngay phiếu nhập vừa lưu ở tab Phiếu kho (không phải kéo làm mới).
      if (res.note) setTransfers((prev) => [res.note as StockTransferNote, ...prev]);
      input.newProducts.forEach((product) => createInventoryProduct(product));
      receiveStock(
        input.lines.map((line) => ({
          sku: line.sku,
          branchId: line.branchId,
          quantity: line.quantity,
          importPrice: line.importPrice,
        }))
      );
      // Tải lại tồn kho thật từ server: id dòng, ngưỡng cảnh báo và sản phẩm mới
      // phải khớp dữ liệu server (id tạm ở trên chỉ để hiện ngay).
      try {
        setInventory(await inventoryService.getInventory());
      } catch {
        // Không tải lại được thì giữ số liệu vừa cộng tại chỗ.
      }
      showSuccess(res.message ?? `Đã lưu phiếu nhập ${input.code}`);
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'CODE_ALREADY_EXISTS')) {
        showError(error, 'Không thể lưu phiếu nhập kho.');
      }
      throw error;
    }
  };

  /** Sửa phiếu nhập đã lưu rồi tải lại tồn kho/phiếu để khớp lần cập nhật cuối. */
  const updatePurchase = async (noteId: string, input: UpdatePurchaseReceiptInput) => {
    try {
      const res = await inventoryService.updatePurchaseReceipt(noteId, input);
      if (res.note) {
        setTransfers((prev) =>
          prev.map((note) => (note.id === noteId ? (res.note as StockTransferNote) : note))
        );
      }
      showSuccess(res.message ?? 'Đã cập nhật phiếu nhập');
      await refreshAll();
    } catch (error) {
      showError(error, 'Không thể cập nhật phiếu nhập.');
      throw error;
    }
  };

  const findStaff = (staffId: string) => staff.find((member) => member.id === staffId);

  const addStaff = async (input: NewStaffInput): Promise<Staff> => {
    try {
      const res = await staffService.createStaff(input);
      const created: Staff = USE_MOCK
        ? {
            id: nextStaffId(),
            code: nextStaffCode(staff, input.branchId),
            branchId: input.branchId,
            branchIds: input.branchIds,
            name: input.name,
            phone: input.phone,
            email: input.email,
            role: input.role,
            permissions: input.permissions,
            status: 'ACTIVE',
            isCashier: input.isCashier,
            isActive: false,
            joinedAt: nowIso(),
          }
        : res.staff;
      setStaff((prev) => [created, ...prev]);
      showSuccess(res.message ?? `Đã tạo tài khoản cho ${created.name}`);
      return created;
    } catch (error) {
      showError(error, 'Không thể tạo tài khoản nhân viên.');
      throw error;
    }
  };

  const updateStaff = async (staffId: string, patch: Partial<Staff>) => {
    try {
      const res = await staffService.updateStaff(staffId, {
        phone: patch.phone,
        email: patch.email,
        name: patch.name,
        branchId: patch.branchId,
        branchIds: patch.branchIds,
      });
      setStaff((prev) =>
        prev.map((member) => (member.id === staffId ? { ...member, ...patch } : member))
      );
      showSuccess(res.message ?? 'Đã cập nhật thông tin nhân viên');
    } catch (error) {
      showError(error, 'Không thể cập nhật thông tin nhân viên.');
      throw error;
    }
  };

  const updateStaffPermissions = async (
    staffId: string,
    role: string,
    permissions: StaffPermissions
  ) => {
    try {
      const res = await staffService.updatePermissions(staffId, { role, permissions });
      setStaff((prev) =>
        prev.map((member) =>
          member.id === staffId
            ? {
                ...member,
                role: res.staff?.role ?? role,
                permissions: res.staff?.permissions ?? permissions,
              }
            : member
        )
      );
      showSuccess(res.message ?? 'Đã lưu phân quyền nhân viên');
    } catch (error) {
      showError(error, 'Không thể lưu phân quyền.');
      throw error;
    }
  };

  const lockStaff = async (staffId: string, lockReason?: string) => {
    try {
      const res = await staffService.lockStaff(staffId, lockReason);
      setStaff((prev) =>
        prev.map((member) =>
          member.id === staffId ? { ...member, status: 'LOCKED', lockReason } : member
        )
      );
      showSuccess(res.message ?? 'Đã khoá tài khoản nhân viên');
    } catch (error) {
      showError(error, 'Không thể khoá tài khoản.');
      throw error;
    }
  };

  const unlockStaff = async (staffId: string) => {
    try {
      const res = await staffService.unlockStaff(staffId);
      setStaff((prev) =>
        prev.map((member) =>
          member.id === staffId
            ? {
                ...member,
                status: 'ACTIVE',
                lockReason: undefined,
                isActive: false,
              }
            : member
        )
      );
      showSuccess(res.message ?? 'Đã mở khoá tài khoản nhân viên');
    } catch (error) {
      showError(error, 'Không thể mở khoá tài khoản.');
      throw error;
    }
  };

  const resetStaffPassword = async (staffId: string) => {
    try {
      const res = await staffService.resetPassword(staffId);
      showSuccess(res.message ?? 'Đã gửi email đặt lại mật khẩu');
    } catch (error) {
      showError(error, 'Không thể gửi email đặt lại mật khẩu.');
      throw error;
    }
  };

  const removeStaff = async (staffId: string) => {
    try {
      const res = await staffService.deleteStaff(staffId);
      setStaff((prev) => prev.filter((member) => member.id !== staffId));
      showSuccess(res.message ?? 'Đã xoá nhân viên khỏi hệ thống');
    } catch (error) {
      showError(error, 'Không thể xoá nhân viên.');
      throw error;
    }
  };

  return (
    <AppContext.Provider
      value={{
        currentUser,
        isAuthenticated,
        currentBranch,
        allBranches,
        switchBranch,
        isAdmin,
        canViewStaff: can('staff'),
        can,
        isLoadingData,
        dataError,
        refreshAll,
        login,
        logout,
        updateProfile,
        changePassword,
        requestPasswordChangeCode,
        orders,
        cancelOrder,
        transfers,
        addTransfer,
        updateTransferStatus,
        inventory,
        updateProductPrice,
        receiveStock,
        createInventoryProduct,
        submitPurchase,
    updatePurchase,
        staff,
        findStaff,
        addStaff,
        updateStaff,
        updateStaffPermissions,
        lockStaff,
        unlockStaff,
        resetStaffPassword,
        removeStaff,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
