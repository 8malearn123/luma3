/** Task N4 «تخصيص اللوحة»: each member arranges her own dashboard. */
const ar = {
  dash: {
    customize: 'تخصيص اللوحة', done: 'حفظ التخصيص', cancel: 'إلغاء', saved: 'حُفظت لوحتك.', reset: 'استعادة الافتراضي',
    reset_title: 'استعادة اللوحة الافتراضية؟', reset_body: 'تُحذف ترتيباتك وتعود اللوحة إلى الشكل الافتراضي لدورك. لا تتأثر أي بيانات.', reset_done: 'عادت اللوحة إلى الشكل الافتراضي.',
    editing: 'وضع التخصيص: غيّري الحجم والشكل والترتيب، أو احذفي وأضيفي عناصر. التغييرات لك وحدك.',
    add: 'إضافة عنصر', add_title: 'إضافة عنصر إلى اللوحة', add_hint: 'تظهر هنا العناصر التي تسمح بها صلاحياتك وباقتك فقط.', add_this: 'إضافة {name}', added: 'أُضيف {name}.',
    nothing_to_add: 'لا توجد عناصر أخرى متاحة لك.', empty: 'لوحتك فارغة', empty_hint: 'اضغطي «تخصيص اللوحة» ثم «إضافة عنصر».',
    size: 'الحجم', size_of: 'حجم {name}', view: 'الشكل', view_of: 'شكل عرض {name}',
    sizes: { s: 'صغير', m: 'متوسط', l: 'كبير', xl: 'كامل العرض' },
    views: { number: 'رقم', columns: 'أعمدة يومية', bar: 'أشرطة', donut: 'دائري', table: 'جدول', list: 'قائمة' },
    move_up: 'تقديم {name}', move_down: 'تأخير {name}', remove: 'حذف {name}', drag: 'اسحبي {name} لتغيير مكانه',
    unsaved: 'لديك تغييرات غير محفوظة على اللوحة.',
    w: {
      'kpi.bookings_today': 'حجوزات اليوم', 'kpi.expected_revenue': 'الإيراد المتوقع اليوم', 'kpi.staff_on_duty': 'الموظفات على رأس العمل', 'kpi.occupancy': 'نسبة الإشغال',
      'kpi.my_earnings': 'أرباحي هذا الشهر', 'kpi.profile': 'اكتمال الملف',
      'chart.bookings': 'الحجوزات (٧ أيام)', 'chart.sales': 'المبيعات (٧ أيام)',
      'finance.structure': 'توزيع الإيرادات على البنود (هذا الشهر)', 'finance.expenses': 'المصروفات حسب الفئة (٣٠ يوماً)',
      'list.next_appointments': 'المواعيد القادمة', 'list.my_today': 'مواعيدي اليوم', 'list.staff_today': 'الفريق اليوم',
      'card.reviews': 'آخر التقييمات', 'card.profile': 'اكتمال الملف', 'card.store': 'رمز المتجر', 'card.digest': 'الملخص الدوري', 'card.quick_links': 'روابط سريعة',
    },
  },
};

const en: typeof ar = {
  dash: {
    customize: 'Customize dashboard', done: 'Save layout', cancel: 'Cancel', saved: 'Your dashboard was saved.', reset: 'Restore default',
    reset_title: 'Restore the default dashboard?', reset_body: 'Your arrangement is removed and the dashboard returns to the default for your role. No data is affected.', reset_done: 'The dashboard is back to its default.',
    editing: 'Customizing: change size, form and order, or remove and add widgets. Changes are yours alone.',
    add: 'Add widget', add_title: 'Add a widget to the dashboard', add_hint: 'Only widgets your permissions and plan allow are listed.', add_this: 'Add {name}', added: '{name} added.',
    nothing_to_add: 'No other widgets are available to you.', empty: 'Your dashboard is empty', empty_hint: 'Press "Customize dashboard", then "Add widget".',
    size: 'Size', size_of: 'Size of {name}', view: 'Form', view_of: 'Display form of {name}',
    sizes: { s: 'Small', m: 'Medium', l: 'Large', xl: 'Full width' },
    views: { number: 'Number', columns: 'Daily columns', bar: 'Bars', donut: 'Donut', table: 'Table', list: 'List' },
    move_up: 'Move {name} earlier', move_down: 'Move {name} later', remove: 'Remove {name}', drag: 'Drag {name} to move it',
    unsaved: 'You have unsaved dashboard changes.',
    w: {
      'kpi.bookings_today': 'Bookings today', 'kpi.expected_revenue': 'Expected revenue today', 'kpi.staff_on_duty': 'Staff on duty', 'kpi.occupancy': 'Occupancy',
      'kpi.my_earnings': 'My earnings this month', 'kpi.profile': 'Profile completion',
      'chart.bookings': 'Bookings (7 days)', 'chart.sales': 'Sales (7 days)',
      'finance.structure': 'Revenue by policy category (this month)', 'finance.expenses': 'Expenses by category (30 days)',
      'list.next_appointments': 'Upcoming appointments', 'list.my_today': 'My appointments today', 'list.staff_today': 'Team today',
      'card.reviews': 'Latest reviews', 'card.profile': 'Profile completion', 'card.store': 'Store QR code', 'card.digest': 'Periodic digest', 'card.quick_links': 'Quick links',
    },
  },
};

export const dashboardCustom = { ar, en };
