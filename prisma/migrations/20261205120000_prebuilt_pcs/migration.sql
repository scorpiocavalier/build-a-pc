-- CreateEnum
CREATE TYPE "PrebuiltStatus" AS ENUM ('DRAFT', 'AVAILABLE', 'RESERVED', 'SOLD');

-- AlterEnum
ALTER TYPE "MovementReason" ADD VALUE 'ASSEMBLY';

-- AlterTable
ALTER TABLE "OrderLine" ADD COLUMN     "prebuiltId" TEXT;

-- CreateTable
CREATE TABLE "PrebuiltPc" (
    "id" TEXT NOT NULL,
    "title" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    "status" "PrebuiltStatus" NOT NULL DEFAULT 'DRAFT',
    "orderId" TEXT,
    "listedAt" TIMESTAMP(3),
    "soldAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrebuiltPc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrebuiltItem" (
    "prebuiltId" TEXT NOT NULL,
    "slot" "BuildSlot" NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitCostCents" DOUBLE PRECISION,

    CONSTRAINT "PrebuiltItem_pkey" PRIMARY KEY ("prebuiltId","slot")
);

-- CreateTable
CREATE TABLE "PrebuiltImage" (
    "id" TEXT NOT NULL,
    "prebuiltId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrebuiltImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CartPrebuilt" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "prebuiltId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartPrebuilt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PrebuiltPc_status_idx" ON "PrebuiltPc"("status");

-- CreateIndex
CREATE INDEX "PrebuiltItem_productId_idx" ON "PrebuiltItem"("productId");

-- CreateIndex
CREATE INDEX "PrebuiltImage_prebuiltId_position_idx" ON "PrebuiltImage"("prebuiltId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "CartPrebuilt_cartId_prebuiltId_key" ON "CartPrebuilt"("cartId", "prebuiltId");

-- CreateIndex
CREATE INDEX "OrderLine_prebuiltId_idx" ON "OrderLine"("prebuiltId");

-- AddForeignKey
ALTER TABLE "OrderLine" ADD CONSTRAINT "OrderLine_prebuiltId_fkey" FOREIGN KEY ("prebuiltId") REFERENCES "PrebuiltPc"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrebuiltPc" ADD CONSTRAINT "PrebuiltPc_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrebuiltItem" ADD CONSTRAINT "PrebuiltItem_prebuiltId_fkey" FOREIGN KEY ("prebuiltId") REFERENCES "PrebuiltPc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrebuiltItem" ADD CONSTRAINT "PrebuiltItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrebuiltImage" ADD CONSTRAINT "PrebuiltImage_prebuiltId_fkey" FOREIGN KEY ("prebuiltId") REFERENCES "PrebuiltPc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartPrebuilt" ADD CONSTRAINT "CartPrebuilt_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "Cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartPrebuilt" ADD CONSTRAINT "CartPrebuilt_prebuiltId_fkey" FOREIGN KEY ("prebuiltId") REFERENCES "PrebuiltPc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

