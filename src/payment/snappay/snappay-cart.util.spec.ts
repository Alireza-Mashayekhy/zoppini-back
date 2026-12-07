import {
  buildSnappPayCart,
  buildSnappPayUpdateCart,
  generateSnappPayTransactionId,
  tomanToIrr,
} from './snappay-cart.util';

describe('SnappPay cart builder', () => {
  it('reconciles items + shipping - discount - wallet with the payable amount (IRR)', () => {
    // سفارش: دو قلم ۵۰۰٬۰۰۰ و یک قلم ۳۰۰٬۰۰۰ تومان (قبل از تخفیف)
    // totalPrice=1,300,000  shipping=170,000  discount=200,000
    // finalPrice=1,270,000  wallet=70,000  →  payable=1,200,000 تومان
    const built = buildSnappPayCart({
      orderId: 42,
      lines: [
        {
          id: 1,
          name: 'مانتو',
          category: 'پوشاک زنانه',
          unitPriceToman: 500_000,
          quantity: 2,
        },
        {
          id: 2,
          name: 'شال',
          category: 'پوشاک زنانه',
          unitPriceToman: 300_000,
          quantity: 1,
        },
      ],
      shippingToman: 170_000,
      discountToman: 200_000,
      externalToman: 70_000,
      expectedPayableToman: 1_200_000,
      commissionType: 100,
    });

    expect(built.amount).toBe(12_000_000);
    expect(built.itemsTotalAmount).toBe(13_000_000);
    expect(built.shippingAmount).toBe(1_700_000);
    expect(built.discountAmount).toBe(2_000_000);
    expect(built.externalSourceAmount).toBe(700_000);
    expect(built.totalAmount).toBe(14_700_000);
    expect(built.cartList).toEqual([
      {
        cartId: 42,
        cartItems: [
          {
            id: 1,
            name: 'مانتو',
            category: 'پوشاک زنانه',
            amount: 5_000_000,
            count: 2,
            commissionType: 100,
          },
          {
            id: 2,
            name: 'شال',
            category: 'پوشاک زنانه',
            amount: 3_000_000,
            count: 1,
            commissionType: 100,
          },
        ],
        isShipmentIncluded: true,
        isTaxIncluded: true,
        shippingAmount: 1_700_000,
        taxAmount: 0,
        totalAmount: 14_700_000,
      },
    ]);
  });

  it('sends the fixed shipping once in rial for a discounted multicategory order', () => {
    const built = buildSnappPayCart({
      orderId: 43,
      lines: [
        {
          id: 1,
          name: 'a',
          category: 'a',
          unitPriceToman: 1_000_000,
          quantity: 1,
        },
        {
          id: 2,
          name: 'b',
          category: 'b',
          unitPriceToman: 500_000,
          quantity: 2,
        },
      ],
      shippingToman: 250_000,
      discountToman: 200_000,
      externalToman: 0,
      expectedPayableToman: 2_050_000,
      commissionType: 100,
    });
    expect(built.shippingAmount).toBe(2_500_000);
    expect(built.amount).toBe(20_500_000);
  });

  it('works without discount, wallet and shipping', () => {
    const built = buildSnappPayCart({
      orderId: 7,
      lines: [
        {
          id: 9,
          name: 'کفش',
          category: 'کفش',
          unitPriceToman: 99_000,
          quantity: 1,
        },
      ],
      shippingToman: 0,
      discountToman: 0,
      externalToman: 0,
      expectedPayableToman: 99_000,
      commissionType: 100,
    });

    expect(built.amount).toBe(990_000);
  });

  it('reports the discount when the order-level coupon is not inside the frozen unit prices', () => {
    // سفارش قدیمی: قیمت اقلام شامل کد تخفیف نیست؛ کوپن ۵۰٬۰۰۰ تومان جدا است.
    const built = buildSnappPayCart({
      orderId: 1,
      lines: [
        {
          id: 1,
          name: 'x',
          category: 'y',
          unitPriceToman: 100_000,
          quantity: 1,
        },
      ],
      shippingToman: 0,
      discountToman: 50_000,
      externalToman: 0,
      expectedPayableToman: 50_000,
      commissionType: 100,
    });

    expect(built.discountAmount).toBe(500_000);
    expect(built.amount).toBe(500_000);
  });

  it('rejects a payable amount that cannot be explained by the frozen items', () => {
    expect(() =>
      buildSnappPayCart({
        orderId: 1,
        lines: [
          {
            id: 1,
            name: 'x',
            category: 'y',
            unitPriceToman: 100_000,
            quantity: 1,
          },
        ],
        shippingToman: 0,
        discountToman: 0,
        externalToman: 0,
        // سفارش گران‌تر از جمع اقلام: داده فریز‌شده ناسازگار است
        expectedPayableToman: 150_000,
        commissionType: 100,
      }),
    ).toThrow();
  });

  it('does not subtract an already-frozen coupon twice (order 461 regression)', () => {
    // بازسازی سفارش ۴۶۱: مشتری کد تخفیف ۹۹٪ زده و قیمت واحد اقلام **پس از
    // تخفیف** فریز شده است (items=468,000 تومان، eript = order.discount
    // در دیتابیس 46,332,000 تومان که ۹۹×items است).
    const built = buildSnappPayCart({
      orderId: 461,
      lines: [
        {
          id: 468,
          name: 'کالای تخفیف‌خورده',
          category: 'پوشاک',
          unitPriceToman: 93_600,
          quantity: 5,
        },
      ],
      shippingToman: 0,
      // کد تخفیف قبلاً داخل قیمت واحد است؛ صفر می‌فرستیم تا دوبار کسر نشود
      discountToman: 0,
      externalToman: 0,
      expectedPayableToman: 468_000,
      commissionType: 100,
    });

    expect(built.itemsTotalAmount).toBe(4_680_000);
    expect(built.totalAmount).toBe(4_680_000);
    expect(built.discountAmount).toBe(0);
    expect(built.amount).toBe(4_680_000);
  });

  it('rejects empty lines and non-positive payable amounts', () => {
    expect(() =>
      buildSnappPayCart({
        orderId: 1,
        lines: [],
        shippingToman: 0,
        discountToman: 0,
        externalToman: 0,
        expectedPayableToman: 0,
        commissionType: 100,
      }),
    ).toThrow();

    expect(() =>
      buildSnappPayCart({
        orderId: 1,
        lines: [
          {
            id: 1,
            name: 'x',
            category: 'y',
            unitPriceToman: 10_000,
            quantity: 1,
          },
        ],
        shippingToman: 0,
        discountToman: 0,
        // کیف پول کل مبلغ را پوشش داده؛ چیزی برای اسنپ‌پی نمی‌ماند
        externalToman: 10_000,
        expectedPayableToman: 0,
        commissionType: 100,
      }),
    ).toThrow();
  });

  it('tolerates per-unit IRR rounding drift only within bounds', () => {
    const built = buildSnappPayCart({
      orderId: 1,
      lines: [
        {
          id: 1,
          name: 'x',
          category: 'y',
          unitPriceToman: 100.55,
          quantity: 3,
        },
      ],
      shippingToman: 0,
      discountToman: 0,
      externalToman: 0,
      expectedPayableToman: 301.65,
      commissionType: 100,
    });

    // مبلغ درگاه همان مبلغ واقعی سفارش است؛ اختلاف گرد کردن هر واحد
    // (۳۰۱۸ در برابر ۳۰۱۶/۵ ریال) به‌عنوان discountAmount گزارش می‌شود
    // تا جمع سبد اسنپ‌پی با amount بخواند.
    expect(built.amount).toBe(3017);
    expect(built.discountAmount).toBe(1);
    expect(built.totalAmount).toBe(3018);
  });

  it('builds an update cart by reducing counts and dropping removed items', () => {
    const original = buildSnappPayCart({
      orderId: 42,
      lines: [
        {
          id: 1,
          name: 'مانتو',
          category: 'پوشاک',
          unitPriceToman: 500_000,
          quantity: 2,
        },
        {
          id: 2,
          name: 'شال',
          category: 'پوشاک',
          unitPriceToman: 300_000,
          quantity: 1,
        },
      ],
      shippingToman: 170_000,
      discountToman: 0,
      externalToman: 0,
      expectedPayableToman: 1_470_000,
      commissionType: 100,
    });

    const updated = buildSnappPayUpdateCart(
      original.cartList[0],
      new Map([
        [1, 1],
        [2, 0],
      ]),
      original.discountAmount,
      original.externalSourceAmount,
    );

    expect(updated.cartList[0].cartItems).toHaveLength(1);
    expect(updated.cartList[0].cartItems[0]).toMatchObject({ id: 1, count: 1 });
    // یک مانتو (۵۰۰ هزار تومان) + ارسال (۱۷۰ هزار تومان) = ۶۷۰ هزار تومان
    expect(updated.amount).toBe(6_700_000);
  });

  it('rejects update counts above the original count and unknown items', () => {
    const original = buildSnappPayCart({
      orderId: 42,
      lines: [
        {
          id: 1,
          name: 'x',
          category: 'y',
          unitPriceToman: 10_000,
          quantity: 1,
        },
      ],
      shippingToman: 0,
      discountToman: 0,
      externalToman: 0,
      expectedPayableToman: 10_000,
      commissionType: 100,
    });

    expect(() =>
      buildSnappPayUpdateCart(original.cartList[0], new Map([[1, 2]]), 0, 0),
    ).toThrow();
    expect(() =>
      buildSnappPayUpdateCart(original.cartList[0], new Map([[99, 1]]), 0, 0),
    ).toThrow();
    expect(() =>
      buildSnappPayUpdateCart(original.cartList[0], new Map([[1, 0]]), 0, 0),
    ).toThrow();
  });

  it('converts Toman to IRR and generates unique letter-bearing transaction ids', () => {
    expect(tomanToIrr(12_345)).toBe(123_450);
    expect(tomanToIrr(0)).toBe(0);

    const ids = new Set(
      Array.from({ length: 100 }, () => generateSnappPayTransactionId(123)),
    );

    expect(ids.size).toBe(100);

    for (const id of ids) {
      expect(id.length).toBeGreaterThanOrEqual(10);
      expect(id).toMatch(/[A-Z]/);
      expect(id).toMatch(/^[A-Z0-9]+$/);
    }
  });

  it('acceptance scenario: two decreasing Updates each lower than the previous total (flags always true)', () => {
    // سناریوی پذیرش (بخش ۲): محصول A قیمت عادی تعداد ۲، محصول B تعداد ۱،
    // کد تخفیف ۳۰٬۰۰۰ تومان که **در قیمت اقلام لحاظ نشده** (سفارش قدیمی)،
    // ارسال ۵۰٬۰۰۰ تومان.
    const original = buildSnappPayCart({
      orderId: 55,
      lines: [
        { id: 1, name: 'A', category: 'پوشاک', unitPriceToman: 200_000, quantity: 2 },
        { id: 2, name: 'B', category: 'پوشاک', unitPriceToman: 150_000, quantity: 1 },
      ],
      shippingToman: 50_000,
      discountToman: 30_000, // فقط کوپن
      externalToman: 0,
      expectedPayableToman: 570_000,
      commissionType: 100,
    });

    // پرچم‌ها همیشه true
    expect(original.cartList[0].isShipmentIncluded).toBe(true);
    expect(original.cartList[0].isTaxIncluded).toBe(true);

    // مبلغ اولیه: (۲۰۰×۲ + ۱۵۰) + ۵۰ ارسال − ۳۰ کوپن = ۵۷۰٬۰۰۰ تومان
    const initial = original.amount;
    expect(original.discountAmount).toBe(300_000);
    expect(initial).toBe(5_700_000);

    // Update 1: کاهش تعداد محصول A از ۲ به ۱
    const afterUpdate1 = buildSnappPayUpdateCart(
      original.cartList[0],
      new Map([
        [1, 1],
        [2, 1],
      ]),
      original.discountAmount,
      original.externalSourceAmount,
    );
    const update1Amount = afterUpdate1.amount;
    // (۲۰۰ + ۱۵۰) + ۵۰ ارسال − ۳۰ کوپن = ۳۷۰٬۰۰۰ تومان → کمتر از اولیه
    expect(afterUpdate1.discountAmount).toBe(300_000);
    expect(update1Amount).toBe(3_700_000);
    expect(update1Amount).toBeLessThan(initial);

    // Update 2: حذف کامل محصول B (count=0) → باید از cartItems حذف شود
    const afterUpdate2 = buildSnappPayUpdateCart(
      afterUpdate1.cartList[0],
      new Map([
        [1, 1],
        [2, 0],
      ]),
      afterUpdate1.discountAmount,
      afterUpdate1.externalSourceAmount,
    );
    const update2Amount = afterUpdate2.amount;
    // ۲۰۰ + ۵۰ ارسال − ۳۰ کوپن = ۲۲۰٬۰۰۰ تومان → کمتر از Update 1
    expect(update2Amount).toBe(2_200_000);
    expect(update2Amount).toBeLessThan(update1Amount);
    // محصول B از cartItems حذف شده است
    expect(afterUpdate2.cartList[0].cartItems).toHaveLength(1);
    expect(afterUpdate2.cartList[0].cartItems[0]).toMatchObject({ id: 1, count: 1 });
  });
});
